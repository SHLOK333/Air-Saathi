"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Lock, Mic, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Bot, getShopBot } from "@/components/Bot";
import { SEED_SHOPS } from "@/lib/seed";
import { speakText } from "@/lib/speech-client";
import { Order, OrderStatus, Product } from "@/lib/types";

async function parseMerchantResponse(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Merchant request failed (${res.status})`);
  return data;
}

export default function MerchantDashboardPage() {
  const [authenticated, setAuthenticated] = useState(false);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState("");
  const [shopId, setShopId] = useState(SEED_SHOPS[0].id);
  const [shopName, setShopName] = useState(SEED_SHOPS[0].name);
  const [apiError, setApiError] = useState("");
  const [voiceUpdateSucceeded, setVoiceUpdateSucceeded] = useState(false);
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [summary, setSummary] = useState({ ordersToday: 0, revenueTodayInr: 0 });

  const [newName, setNewName] = useState("");
  const [newPrice, setNewPrice] = useState("");
  const [newUnit, setNewUnit] = useState("1 kg");
  const [voiceCommand, setVoiceCommand] = useState("");
  const [voiceStatus, setVoiceStatus] = useState("");
  const [upiIdInput, setUpiIdInput] = useState("");
  const [upiStatus, setUpiStatus] = useState("");
  const [catalogQuery, setCatalogQuery] = useState("");

  const loadMerchantData = useCallback(async () => {
    try {
      const res = await fetch("/api/merchant");
      const data = await parseMerchantResponse(res);
      setShopId(data.shopId);
      setShopName(data.shop?.name || data.shopId);
      if (data.shop?.upiId) setUpiIdInput((prev) => prev || data.shop.upiId);
      setCatalog(data.catalog || []);
      setOrders(data.orders || []);
      setSummary(data.summary || { ordersToday: 0, revenueTodayInr: 0 });
    } catch (error) {
      if (error instanceof Error && error.message === "Merchant authentication required") {
        setAuthenticated(false);
        setPinError("Your merchant session expired. Please sign in again.");
      }
      setApiError(error instanceof Error ? error.message : "Could not load merchant data");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/merchant");
        if (res.status === 401) return;
        const data = await parseMerchantResponse(res);
        if (cancelled) return;
        setShopId(data.shopId);
        setShopName(data.shop?.name || data.shopId);
        if (data.shop?.upiId) setUpiIdInput(data.shop.upiId);
        setCatalog(data.catalog || []);
        setOrders(data.orders || []);
        setSummary(data.summary || { ordersToday: 0, revenueTodayInr: 0 });
        setAuthenticated(true);
      } catch (error) {
        if (!cancelled) setApiError(error instanceof Error ? error.message : "Could not check merchant session");
      } finally {
        if (!cancelled) setSessionChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const postMerchantAction = async (payload: Record<string, unknown>) => {
    try {
      const res = await fetch("/api/merchant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await parseMerchantResponse(res);
      setApiError("");
      return data;
    } catch (error) {
      setApiError(error instanceof Error ? error.message : "Merchant request failed");
      return null;
    }
  };

  useEffect(() => {
    if (!authenticated) return;
    loadMerchantData();
    const interval = setInterval(loadMerchantData, 2000);
    return () => clearInterval(interval);
  }, [authenticated, loadMerchantData]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError("");
    try {
      const res = await fetch("/api/merchant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "login", pin, shopId }),
      });
      await parseMerchantResponse(res);
      setAuthenticated(true);
      setPin("");
      setApiError("");
      await loadMerchantData();
    } catch (error) {
      setPinError(error instanceof Error ? error.message : "Merchant sign-in failed");
    }
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newPrice) return;
    const data = await postMerchantAction({
      action: "upsert_product",
      name: newName,
      priceInr: Number(newPrice),
      unit: newUnit,
    });
    if (!data?.product) return;
    setNewName("");
    setNewPrice("");
    await loadMerchantData();
  };

  const handleToggleStock = async (productId: string) => {
    const data = await postMerchantAction({ action: "toggle_stock", productId });
    if (!data?.product) return;
    await loadMerchantData();
  };

  const handleUpdatePrice = async (product: Product, nextPrice: number) => {
    if (Number.isNaN(nextPrice) || nextPrice < 0) return;
    const data = await postMerchantAction({
      action: "upsert_product",
      ...product,
      priceInr: nextPrice,
    });
    if (!data?.product) return;
    await loadMerchantData();
  };

  const handleDeleteProduct = async (productId: string) => {
    const data = await postMerchantAction({ action: "delete_product", productId });
    if (!data?.deleted) return;
    await loadMerchantData();
  };

  const handleOrderStatus = async (orderId: string, status: OrderStatus) => {
    const data = await postMerchantAction({ action: "update_order_status", orderId, status });
    if (!data?.order) return;
    await loadMerchantData();
  };

  const handleVoiceCatalogUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voiceCommand.trim()) return;
    const data = await postMerchantAction({ action: "voice_update", utterance: voiceCommand });
    if (!data) return;
    setVoiceUpdateSucceeded(Boolean(data.updated));
    setVoiceStatus(data.reply || "Price update did not complete");
    if (data.updated && data.reply) await speakText(data.reply, "en-IN");
    setVoiceCommand("");
    if (data.updated) await loadMerchantData();
  };

  const handleLogout = async () => {
    const data = await postMerchantAction({ action: "logout" });
    if (!data) return;
    setAuthenticated(false);
    setSessionChecked(true);
    setCatalog([]);
    setOrders([]);
    setUpiIdInput("");
    setUpiStatus("");
    setVoiceStatus("");
    setApiError("");
    setPinError("");
  };

  const handleRefresh = () => {
    setApiError("");
    void loadMerchantData();
  };

  if (!sessionChecked) {
    return <p className="text-sm text-[#6e6e73]">Checking merchant session…</p>;
  }

  if (!authenticated) {
    return (
      <section className="mx-auto max-w-md rounded-[20px] bg-white p-6 space-y-5 shadow-[0_2px_12px_rgba(0,0,0,0.05)]">
        <div className="flex items-center gap-3 text-black">
          <div className="flex size-10 items-center justify-center rounded-full bg-[#e5e5ea]">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-2xl font-bold">Merchant Login</h1>
        </div>
        <p className="text-base text-[#6e6e73]">
          Sign in to manage one shop&apos;s products, UPI ID, and live orders.
          {process.env.NODE_ENV === "development" && (
            <> Development demo PIN: <code className="rounded bg-[#f5f5f7] px-1.5 py-0.5 font-semibold text-black">1234</code>.</>
          )}
        </p>
        <form onSubmit={handleLogin} className="space-y-4">
          <label className="block space-y-1 text-sm font-medium text-[#6e6e73]">
            Shop for this session
            <select
              aria-label="Select shop for this session"
              value={shopId}
              onChange={(e) => {
                const shop = SEED_SHOPS.find((candidate) => candidate.id === e.target.value);
                setShopId(e.target.value);
                if (shop) setShopName(shop.name);
                setUpiIdInput("");
                setUpiStatus("");
              }}
              className="w-full rounded-full bg-[#f5f5f7] px-4 py-3 text-base text-black"
            >
              {SEED_SHOPS.map((shop) => (
                <option key={shop.id} value={shop.id}>{shop.name}</option>
              ))}
            </select>
          </label>
          <input
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="Enter 4-digit PIN"
            aria-label="Shop PIN"
            className="w-full rounded-full border border-[#c6c6c8] bg-[#f5f5f7] px-5 py-3 text-xl tracking-widest text-black"
          />
          {pinError && <p className="text-sm font-medium text-[#ff3b30]">{pinError}</p>}
          <button
            type="submit"
            className="pressable w-full rounded-full bg-black py-3.5 text-lg font-semibold text-white"
          >
            Unlock Dashboard
          </button>
        </form>
      </section>
    );
  }

  const bot = getShopBot(shopId);

  return (
    <div className="space-y-5 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Bot color={bot.color} shape={bot.shape} size={40} mood="awake" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-black">Merchant</h1>
            <p className="text-sm text-[#6e6e73]">{shopName}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRefresh}
            aria-label="Refresh dashboard"
            className="pressable flex size-9 items-center justify-center rounded-full bg-[#e5e5ea] text-black"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="pressable rounded-full bg-[#e5e5ea] px-4 py-2 text-sm font-semibold text-black"
          >
            Log out
          </button>
        </div>
      </div>
      {apiError && <p role="alert" className="rounded-xl bg-[#fff0ef] p-3 text-sm font-medium text-[#c62828]">{apiError}</p>}

      {/* Shop UPI ID Editor */}
      <section className="rounded-[16px] bg-white p-5 space-y-3 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
        <h2 className="text-base font-semibold text-black">Shop UPI ID (for UPI Blink)</h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setUpiStatus("");
            const data = await postMerchantAction({ action: "update_upi_id", upiId: upiIdInput });
            if (!data) return;
            if (data.shop) {
              setUpiIdInput(data.shop.upiId);
              setUpiStatus(`Saved UPI ID: ${data.shop.upiId}`);
            }
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={upiIdInput}
            onChange={(e) => setUpiIdInput(e.target.value)}
            placeholder="e.g. yourshop@okaxis"
            aria-label="Shop UPI ID"
            className="flex-1 rounded-full border border-[#c6c6c8] bg-[#f5f5f7] px-4 py-2 text-base text-black"
          />
          <button
            type="submit"
            className="pressable rounded-full bg-black px-5 py-2 text-sm font-semibold text-white"
          >
            Save UPI
          </button>
        </form>
        {upiStatus && <p className="text-sm font-medium text-[#34c759]">{upiStatus}</p>}
      </section>

      {/* Daily Summary */}
      <section className="grid grid-cols-2 gap-3">
        <div className="rounded-[16px] bg-white p-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
          <p className="text-xs font-medium uppercase tracking-wide text-[#6e6e73]">Orders Today</p>
          <p className="mt-1 text-3xl font-bold text-black">{summary.ordersToday}</p>
        </div>
        <div className="rounded-[16px] bg-white p-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
          <p className="text-xs font-medium uppercase tracking-wide text-[#6e6e73]">Revenue Today</p>
          <p className="mt-1 text-3xl font-bold text-[#34c759]">₹{summary.revenueTodayInr}</p>
        </div>
      </section>

      {/* Voice Catalog Update */}
      <section className="rounded-[16px] bg-white p-5 space-y-3 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
        <h2 className="flex items-center gap-2 text-base font-semibold text-black">
          <Mic className="h-4 w-4" /> Quick Price Update by Voice / Command
        </h2>
        <form onSubmit={handleVoiceCatalogUpdate} className="flex gap-2">
          <input
            type="text"
            value={voiceCommand}
            onChange={(e) => setVoiceCommand(e.target.value)}
            placeholder='e.g. "Milk ka daam 32 rupaye kar do"'
            className="flex-1 rounded-full border border-[#c6c6c8] bg-[#f5f5f7] px-4 py-2 text-base text-black"
          />
          <button
            type="submit"
            className="pressable rounded-full bg-black px-5 py-2 text-sm font-semibold text-white"
          >
            Update
          </button>
        </form>
        {voiceStatus && (
          <p className={`text-sm font-medium ${voiceUpdateSucceeded ? "text-[#34c759]" : "text-[#c62828]"}`}>
            {voiceStatus}
          </p>
        )}
      </section>

      {/* Live Incoming Orders */}
      <section className="rounded-[16px] bg-white p-5 space-y-3 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
        <h2 className="text-lg font-bold text-black">Incoming Orders (Live)</h2>
        {orders.length === 0 ? (
          <p className="text-base text-[#6e6e73]">No orders yet for this shop.</p>
        ) : (
          <div className="divide-y divide-[#c6c6c8]/50">
            {orders.map((order) => (
              <div key={order.id} className="py-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-base font-bold text-black">
                      {order.id} · ₹{order.totalInr}
                    </p>
                    <p className="text-sm text-[#6e6e73]">
                      {order.items.map((i) => `${i.quantity}x ${i.name}`).join(", ")}
                    </p>
                  </div>
                  <span className="rounded-full bg-[#f5f5f7] px-3 py-1 text-xs font-bold uppercase text-black">
                    {order.status}
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleOrderStatus(order.id, "ready")}
                    className="pressable rounded-full bg-[#e5e5ea] px-4 py-1.5 text-sm font-semibold text-black"
                  >
                    Mark Ready
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOrderStatus(order.id, "collected")}
                    className="pressable flex items-center gap-1 rounded-full bg-black px-4 py-1.5 text-sm font-semibold text-white"
                  >
                    <Check className="h-3.5 w-3.5" /> Collected
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Add Product */}
      <section className="rounded-[16px] bg-white p-5 space-y-3 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
        <h2 className="text-lg font-bold text-black">Add Product</h2>
        <form onSubmit={handleAddProduct} className="grid gap-2.5 sm:grid-cols-4">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Product name"
            className="rounded-full border border-[#c6c6c8] bg-[#f5f5f7] px-4 py-2 text-base text-black sm:col-span-2"
          />
          <input
            type="number"
            value={newPrice}
            onChange={(e) => setNewPrice(e.target.value)}
            placeholder="Price ₹"
            className="rounded-full border border-[#c6c6c8] bg-[#f5f5f7] px-4 py-2 text-base text-black"
          />
          <div className="flex gap-2">
            <input
              type="text"
              value={newUnit}
              onChange={(e) => setNewUnit(e.target.value)}
              placeholder="Unit"
              className="w-24 rounded-full border border-[#c6c6c8] bg-[#f5f5f7] px-3 py-2 text-base text-black"
            />
            <button
              type="submit"
              aria-label="Add product"
              className="pressable flex size-10 items-center justify-center rounded-full bg-black text-white"
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>
        </form>
      </section>

      {/* Product Catalog */}
      <section className="rounded-[16px] bg-white p-5 space-y-3 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-black">Catalog ({catalog.length} items)</h2>
          <input
            type="search"
            value={catalogQuery}
            onChange={(e) => setCatalogQuery(e.target.value)}
            placeholder="Filter items..."
            aria-label="Filter catalog items"
            className="rounded-full border border-[#c6c6c8] bg-[#f5f5f7] px-3.5 py-1.5 text-sm text-black placeholder:text-[#6e6e73]"
          />
        </div>
        <div className="divide-y divide-[#c6c6c8]/50">
          {catalog
            .filter((p) =>
              !catalogQuery.trim()
                ? true
                : p.name.toLowerCase().includes(catalogQuery.trim().toLowerCase())
            )
            .map((product) => (
            <div
              key={product.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div>
                <p className="text-base font-semibold text-black">{product.name}</p>
                <p className="text-xs text-[#6e6e73]">{product.unit}</p>
              </div>
              <div className="flex items-center gap-2.5">
                <div className="flex items-center gap-1 rounded-full bg-[#f5f5f7] px-3 py-1">
                  <span className="text-sm text-[#6e6e73]">₹</span>
                  <input
                    type="number"
                    aria-label={`Price for ${product.name}`}
                    defaultValue={product.priceInr}
                    onBlur={(e) => handleUpdatePrice(product, Number(e.target.value))}
                    className="w-16 bg-transparent text-base font-bold text-black focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleStock(product.id)}
                  className={`pressable rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                    product.inStock
                      ? "bg-[#34c759] text-white"
                      : "bg-[#e5e5ea] text-[#6e6e73]"
                  }`}
                >
                  {product.inStock ? "In Stock" : "Out of Stock"}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteProduct(product.id)}
                  aria-label={`Delete ${product.name}`}
                  className="pressable flex size-8 items-center justify-center rounded-full bg-[#f5f5f7] text-[#6e6e73] hover:text-[#ff3b30]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
