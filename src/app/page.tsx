"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Keyboard,
  List,
  MapPin,
  Mic,
  MicOff,
  Minus,
  Navigation,
  Plus,
  Radar as RadarIcon,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  Volume2,
  X,
} from "lucide-react";
import { Bot, getShopBot } from "@/components/Bot";
import { SpatialRadar } from "@/components/Radar";
import { UpiBlinkCard } from "@/components/UpiBlinkCard";
import { GestureControl } from "@/components/GestureControl";
import { SpatialGestureController, SpatialGesture } from "@/lib/gesture-controller";
import {
  speakText,
  startBrowserSpeechRecognition,
  transcribeBlobOrFallback,
} from "@/lib/speech-client";
import {
  AgentTurnResponse,
  Payment,
  Product,
  SessionState,
  Shop,
  SupportedLanguage,
} from "@/lib/types";

const WELCOME_LINE =
  "Welcome to Air Saathi. You can ask me to find a shop or buy something nearby. What are you looking for?";

const CONFIDENCE_THRESHOLD = 0.6;
const SILENCE_PROMPT_MS = 8000;
const SILENCE_IDLE_MS = 30000;

interface ChatMessage {
  id: string;
  from: "you" | "agent";
  text: string;
}

export default function CustomerVoicePage() {
  const [sessionId] = useState<string>(() => {
    if (typeof window === "undefined") return "demo-session";
    const saved = window.localStorage.getItem("air-saathi-session-id");
    if (saved) return saved;
    const id = `sess-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem("air-saathi-session-id", id);
    return id;
  });

  const [session, setSession] = useState<SessionState | null>(null);
  const [shops, setShops] = useState<Shop[]>([]);
  const [activeCatalog, setActiveCatalog] = useState<Product[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: "welcome", from: "agent", text: WELCOME_LINE },
  ]);
  const [language, setLanguage] = useState<SupportedLanguage>("en-IN");
  const [isListening, setIsListening] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showTypeFallback, setShowTypeFallback] = useState(false);
  const [typedInput, setTypedInput] = useState("");
  const [pendingApproval, setPendingApproval] = useState<Payment | null>(null);
  const [upiBlinkPayment, setUpiBlinkPayment] = useState<Payment | null>(null);
  const [receipt, setReceipt] = useState<Payment | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [limitInput, setLimitInput] = useState("500");
  const [coords, setCoords] = useState<{ lat?: number; lng?: number }>({});
  const [statusNotice, setStatusNotice] = useState<string>("");
  const [viewMode, setViewMode] = useState<"radar" | "list">("radar");
  const [gesturesEnabled, setGesturesEnabled] = useState(false);
  const [gestureStatus, setGestureStatus] = useState("");

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const stopBrowserRecRef = useRef<(() => void) | null>(null);
  const silencePromptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const silenceIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gestureControllerRef = useRef<SpatialGestureController | null>(null);

  const clearSilenceTimers = useCallback(() => {
    if (silencePromptTimerRef.current) clearTimeout(silencePromptTimerRef.current);
    if (silenceIdleTimerRef.current) clearTimeout(silenceIdleTimerRef.current);
  }, []);

  const pushAgentLine = useCallback((text: string) => {
    setMessages((prev) => [
      ...prev.slice(-7),
      { id: `a-${Date.now()}-${Math.random()}`, from: "agent", text },
    ]);
  }, []);

  const loadInitialState = useCallback(async () => {
    try {
      const sessPromise = fetch(`/api/agent?sessionId=${encodeURIComponent(sessionId)}`);
      const shopsPromise =
        coords.lat !== undefined && coords.lng !== undefined
          ? fetch(`/api/shops?lat=${coords.lat}&lng=${coords.lng}`)
          : null;
      const [sessRes, shopsRes] = await Promise.all([sessPromise, shopsPromise]);
      const sessData = await sessRes.json();
      const shopsData = shopsRes ? await shopsRes.json() : null;
      if (sessData.session) {
        setSession(sessData.session);
        setLimitInput(String(sessData.session.spendLimitInr));
      }
      if (shopsData?.shops) {
        setShops(shopsData.shops);
        setStatusNotice("");
      } else {
        setStatusNotice("Allow location access to discover approved nearby shops.");
      }
    } catch {
      setStatusNotice("Could not connect to server.");
    }
  }, [coords.lat, coords.lng, sessionId]);

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => setCoords({})
      );
    }
  }, []);

  useEffect(() => {
    loadInitialState();
  }, [loadInitialState]);

  useEffect(() => {
    if (!session?.selectedShopId) {
      setActiveCatalog([]);
      return;
    }
    fetch(`/api/shops?shopId=${encodeURIComponent(session.selectedShopId)}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.catalog) setActiveCatalog(d.catalog);
      })
      .catch(() => {});
  }, [session?.selectedShopId]);

  const handleUtterance = useCallback(
    async (utterance: string, confidence = 0.95) => {
      clearSilenceTimers();
      const trimmed = utterance.trim();
      if (!trimmed) return;

      setMessages((prev) => [
        ...prev.slice(-7),
        { id: `u-${Date.now()}`, from: "you", text: trimmed },
      ]);

      if (confidence > 0 && confidence < CONFIDENCE_THRESHOLD) {
        const retryLine = "I couldn't hear you clearly. Could you repeat that?";
        pushAgentLine(retryLine);
        await speakText(retryLine, language);
        return;
      }

      setIsProcessing(true);
      try {
        const res = await fetch("/api/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId,
            utterance: trimmed,
            lat: coords.lat,
            lng: coords.lng,
          }),
        });
        const responseBody = await res.json();
        if (!res.ok) {
          throw new Error(
            typeof responseBody.error === "string"
              ? responseBody.error
              : `Agent request failed with status ${res.status}`
          );
        }
        const data = responseBody as AgentTurnResponse;
        if (data.session) setSession(data.session);
        if (data.nearbyShops) setShops(data.nearbyShops);
        if (data.catalog) setActiveCatalog(data.catalog);
        if (data.language) setLanguage(data.language);

        if (data.requiresApproval && data.payment) {
          setPendingApproval(data.payment);
        } else if (data.payment?.status === "success") {
          setPendingApproval(null);
          setReceipt(data.payment);
        }

        pushAgentLine(data.reply);
        await speakText(data.reply, data.language || language);
      } catch (error) {
        const errLine =
          error instanceof Error ? error.message : "Sorry, something went wrong. Please try again.";
        pushAgentLine(errLine);
        await speakText(errLine, language);
      } finally {
        setIsProcessing(false);
      }
    },
    [clearSilenceTimers, coords.lat, coords.lng, language, pushAgentLine, sessionId]
  );

  const stopListening = useCallback(() => {
    clearSilenceTimers();
    setIsListening(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    if (stopBrowserRecRef.current) {
      stopBrowserRecRef.current();
      stopBrowserRecRef.current = null;
    }
  }, [clearSilenceTimers]);

  const startListening = useCallback(async () => {
    if (isListening) {
      stopListening();
      return;
    }

    setStatusNotice("");
    setIsListening(true);

    silencePromptTimerRef.current = setTimeout(async () => {
      const prompt = "Are you still there? You can continue whenever you're ready.";
      pushAgentLine(prompt);
      await speakText(prompt, language);
    }, SILENCE_PROMPT_MS);

    silenceIdleTimerRef.current = setTimeout(() => {
      stopListening();
    }, SILENCE_IDLE_MS);

    try {
      const healthRes = await fetch("/api/health");
      const health = await healthRes.json();

      if (health?.providers?.stt === "browser") {
        const stopper = startBrowserSpeechRecognition(
          language,
          (res) => {
            setIsListening(false);
            clearSilenceTimers();
            handleUtterance(res.transcript, res.confidence);
          },
          (err) => {
            setIsListening(false);
            clearSilenceTimers();
            setStatusNotice(`Mic fallback: ${err}. Use Type instead.`);
          }
        );
        stopBrowserRecRef.current = stopper;
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: true,
        },
      });

      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: "audio/webm" });
        if (blob.size < 200) return;

        setIsProcessing(true);
        const stt = await transcribeBlobOrFallback(blob, language);
        setIsProcessing(false);

        if (stt.provider === "browser" && !stt.transcript) {
          setStatusNotice("Speech API unavailable; using browser speech.");
          return;
        }
        await handleUtterance(stt.transcript, stt.confidence);
      };

      recorder.start();
    } catch {
      setIsListening(false);
      clearSilenceTimers();
      setStatusNotice("Microphone unavailable. Use Type instead.");
    }
  }, [clearSilenceTimers, handleUtterance, isListening, language, pushAgentLine, stopListening]);

  const handleCartDelta = async (productId: string, delta: number) => {
    const res = await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_cart", sessionId, productId, delta }),
    });
    const data = await res.json();
    if (data.session) setSession(data.session);
  };

  const handleApprovalDecision = async (decision: "approve" | "decline") => {
    if (!pendingApproval) return;
    setIsProcessing(true);
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: decision,
          paymentId: pendingApproval.id,
          approvalToken: pendingApproval.approvalToken,
          sessionId,
        }),
      });
      const data = await res.json();
      if (data.session) setSession(data.session);
      setPendingApproval(null);

      if (data.payment?.status === "success") {
        setReceipt(data.payment);
        const line = `Payment successful. Your order has been confirmed. You can collect it from ${data.payment.shopName}.`;
        pushAgentLine(line);
        await speakText(line, language);
      } else {
        const line = "Payment was declined. Your cart is still saved.";
        pushAgentLine(line);
        await speakText(line, language);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePayNow = async (mode: "simulated" | "upi_blink" = "simulated") => {
    if (!session || session.cart.length === 0) return;
    setIsProcessing(true);
    const idempotencyKey = `${sessionId}-${mode}-${session.cart.map((c) => `${c.productId}:${c.quantity}`).join(",")}-${Date.now()}`;
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "initiate", sessionId, idempotencyKey, mode }),
      });
      const data = await res.json();
      if (data.session) setSession(data.session);

      if (mode === "upi_blink" && data.payment) {
        setUpiBlinkPayment(data.payment);
        const line = `Please pay ₹${data.payment.amountInr} to ${data.payment.shopName} using Google Pay, PhonePe, or the QR code.`;
        pushAgentLine(line);
        await speakText(line, language);
      } else if (data.payment?.requiresApproval && data.payment?.status === "pending") {
        setPendingApproval(data.payment);
        const line = `This order costs ₹${data.payment.amountInr}. Please approve the payment on your phone.`;
        pushAgentLine(line);
        await speakText(line, language);
      } else if (data.payment?.status === "success") {
        setReceipt(data.payment);
        const line = `Payment successful. Your order has been confirmed. You can collect it from ${data.payment.shopName}.`;
        pushAgentLine(line);
        await speakText(line, language);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleUpiBlinkResolve = async (decision: "approve" | "decline", upiRef?: string) => {
    if (!upiBlinkPayment) return;
    setIsProcessing(true);
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: decision,
          paymentId: upiBlinkPayment.id,
          approvalToken: upiBlinkPayment.approvalToken,
          sessionId,
          upiRef,
        }),
      });
      const data = await res.json();
      if (data.session) setSession(data.session);
      setUpiBlinkPayment(null);

      if (data.payment?.status === "success") {
        setReceipt(data.payment);
        const line = `Payment confirmed. Your order has been sent to ${data.payment.shopName}.`;
        pushAgentLine(line);
        await speakText(line, language);
      } else {
        const line = "UPI payment was cancelled. Your cart is still saved.";
        pushAgentLine(line);
        await speakText(line, language);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSaveLimit = async (newLimit: number) => {
    setLimitInput(String(newLimit));
    const res = await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "set_spend_limit", sessionId, spendLimitInr: newLimit }),
    });
    const data = await res.json();
    if (data.session) setSession(data.session);
  };

  const handleResetDemo = async () => {
    await fetch("/api/reset", { method: "POST" });
    await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reset_session", sessionId }),
    });
    setPendingApproval(null);
    setUpiBlinkPayment(null);
    setReceipt(null);
    setActiveCatalog([]);
    setMessages([{ id: "welcome", from: "agent", text: WELCOME_LINE }]);
    await loadInitialState();
    setShowSettings(false);
  };

  const selectShopByGesture = async (shop: Shop) => {
    const res = await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "select_shop", sessionId, shopId: shop.id }),
    });
    const data = await res.json();
    if (data.session) setSession(data.session);
    setGestureStatus(`${shop.name} selected`);
    if ("vibrate" in navigator) navigator.vibrate(35);
  };

  const enableSpatialGestures = async () => {
    if (gesturesEnabled) {
      gestureControllerRef.current?.stop();
      gestureControllerRef.current = null;
      setGesturesEnabled(false);
      setGestureStatus("iPhone gestures disabled.");
      return;
    }

    const controller = new SpatialGestureController(
      async (gesture: SpatialGesture) => {
        if (gesture === "turn-left" || gesture === "turn-right") {
          if (pendingApproval || upiBlinkPayment || shops.length === 0) return;
          const currentIndex = shops.findIndex((shop) => shop.id === session?.selectedShopId);
          const baseIndex = currentIndex >= 0 ? currentIndex : 0;
          const direction = gesture === "turn-right" ? 1 : -1;
          const nextIndex = (baseIndex + direction + shops.length) % shops.length;
          await selectShopByGesture(shops[nextIndex]);
          return;
        }

        if (gesture === "nod") {
          if (pendingApproval) {
            await handleApprovalDecision("approve");
          } else if (upiBlinkPayment) {
            await handleUpiBlinkResolve("approve");
          } else if (!isListening && !isProcessing) {
            setGestureStatus("Agent woken. Listening...");
            if ("vibrate" in navigator) navigator.vibrate([35, 45, 35]);
            await startListening();
          }
          return;
        }

        if (gesture === "shake") {
          if (pendingApproval) {
            await handleApprovalDecision("decline");
          } else if (upiBlinkPayment) {
            await handleUpiBlinkResolve("decline");
          } else if (isListening) {
            stopListening();
            setGestureStatus("Conversation stopped.");
          }
          if ("vibrate" in navigator) navigator.vibrate([25, 30, 25]);
        }
      },
      setGestureStatus
    );

    gestureControllerRef.current = controller;
    const started = await controller.start();
    setGesturesEnabled(started);
  };

  const cartTotal = (session?.cart || []).reduce(
    (sum, item) => sum + item.priceInr * item.quantity,
    0
  );
  const selectedShop = shops.find((s) => s.id === session?.selectedShopId) ?? null;
  const activeBot = getShopBot(selectedShop?.id);
  const latestAgentMessage = [...messages].reverse().find((m) => m.from === "agent")?.text || WELCOME_LINE;

  return (
    <div className="space-y-4">
      {/* Top Status & Controls */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
          <MapPin className="h-3.5 w-3.5 text-black" aria-hidden="true" />
          <span className="text-[13px] font-semibold text-black">
            {selectedShop ? selectedShop.name : "Pune"}
          </span>
          {selectedShop && (
            <span className="text-[12px] text-[#6e6e73]">
              · {selectedShop.distanceMeters ?? 0}m
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex rounded-full bg-[#e5e5ea] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("radar")}
              aria-label="Spatial radar view"
              className={`flex h-7 w-8 items-center justify-center rounded-full transition ${
                viewMode === "radar" ? "bg-white text-black shadow-sm" : "text-[#6e6e73]"
              }`}
            >
              <RadarIcon size={14} />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              aria-label="List view"
              className={`flex h-7 w-8 items-center justify-center rounded-full transition ${
                viewMode === "list" ? "bg-white text-black shadow-sm" : "text-[#6e6e73]"
              }`}
            >
              <List size={14} />
            </button>
          </div>

          <select
            aria-label="Preferred language"
            value={language}
            onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
            className="rounded-full bg-white px-3 py-1.5 text-[13px] font-semibold text-black shadow-[0_1px_3px_rgba(0,0,0,0.05)]"
          >
            <option value="en-IN">EN</option>
            <option value="hi-IN">HI</option>
            <option value="mr-IN">MR</option>
            <option value="ta-IN">TA</option>
            <option value="bn-IN">BN</option>
            <option value="te-IN">TE</option>
          </select>

          <button
            type="button"
            onClick={() => setShowSettings(true)}
            aria-label="Open settings"
            className="pressable flex size-8 items-center justify-center rounded-full bg-white text-black shadow-[0_1px_3px_rgba(0,0,0,0.05)]"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Spatial Radar */}
      {viewMode === "radar" && shops.length > 0 && (
        <section className="rounded-[22px] border border-black/[0.04] bg-white px-4 py-4 shadow-[0_2px_16px_rgba(0,0,0,0.04)]">
          <SpatialRadar
            shops={shops}
            selectedShopId={session?.selectedShopId ?? null}
            onSelectShop={(shop) => handleUtterance(shop.name, 1.0)}
            radius={92}
          />
          <p className="mt-1 text-center text-[12px] font-medium text-[#6e6e73]">
            {selectedShop
              ? `${selectedShop.name} is active · Tap items or speak to order`
              : "Tap an agent around you or speak to connect"}
          </p>
        </section>
      )}

      {/* Quick Menu Strip when a shop is connected */}
      {selectedShop && activeCatalog.length > 0 && (
        <section aria-label="Popular items" className="space-y-1.5">
          <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[#6e6e73]">
            {selectedShop.name} Menu ({activeCatalog.filter((p) => p.inStock).length} available)
          </p>
          <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
            {activeCatalog
              .filter((p) => p.inStock)
              .slice(0, 10)
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleUtterance(`One ${item.name}`, 1.0)}
                  className="pressable shrink-0 rounded-full border border-black/[0.06] bg-white px-3.5 py-2 text-[13px] font-semibold text-black shadow-[0_1px_4px_rgba(0,0,0,0.04)]"
                >
                  {item.name} <span className="text-[#6e6e73]">· ₹{item.priceInr}</span>
                </button>
              ))}
          </div>
        </section>
      )}

      {/* Conversation Card */}
      <section
        aria-live="polite"
        aria-label="Air Saathi conversation"
        className="rounded-[22px] border border-black/[0.04] bg-white p-4 shadow-[0_2px_16px_rgba(0,0,0,0.04)] space-y-3.5"
      >
        <div className="flex items-center justify-between border-b border-black/[0.05] pb-3">
          <div className="flex items-center gap-2.5">
            <Bot
              color={activeBot.color}
              shape={activeBot.shape}
              size={38}
              mood={isProcessing ? "speaking" : isListening ? "awake" : "idle"}
            />
            <div>
              <p className="text-[15px] font-bold text-black">
                {selectedShop ? selectedShop.name : "Air Saathi"}
              </p>
              <div className="flex items-center gap-1.5 text-[12px] text-[#6e6e73]">
                {(isListening || isProcessing) && (
                  <span className="flex h-3 items-center gap-0.5" aria-hidden="true">
                    {[0, 150, 300].map((d) => (
                      <span
                        key={d}
                        className="loop-wave h-2.5 w-0.5 rounded-full bg-black"
                        style={{ animationDelay: `${d}ms` }}
                      />
                    ))}
                  </span>
                )}
                <span>
                  {isProcessing
                    ? "Thinking..."
                    : isListening
                      ? "Listening..."
                      : "Ready for voice"}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => speakText(latestAgentMessage, language)}
            aria-label="Replay last reply"
            className="pressable flex items-center gap-1 rounded-full bg-[#f5f5f7] px-3 py-1.5 text-[12px] font-semibold text-black"
          >
            <Volume2 className="h-3.5 w-3.5" /> Replay
          </button>
        </div>

        <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
          {messages.map((m) =>
            m.from === "you" ? (
              <p
                key={m.id}
                className="rise ml-auto max-w-[82%] rounded-[18px] bg-black px-3.5 py-2 text-[15px] leading-snug text-white"
              >
                {m.text}
              </p>
            ) : (
              <p
                key={m.id}
                className="rise mr-auto max-w-[88%] rounded-[18px] bg-[#e5e5ea] px-3.5 py-2 text-[16px] font-medium leading-snug text-black"
              >
                {m.text}
              </p>
            )
          )}
        </div>

        {statusNotice && (
          <p className="text-[12px] font-medium text-[#ff3b30]">{statusNotice}</p>
        )}
      </section>

      {/* Over-limit Phone Approval Screen */}
      {pendingApproval && (
        <section
          aria-label="Phone payment approval required"
          className="rise rounded-[22px] border-2 border-black bg-white p-5 space-y-4 shadow-[0_8px_28px_rgba(0,0,0,0.08)]"
        >
          <div className="flex items-center gap-2.5 text-black">
            <ShieldAlert className="h-6 w-6 shrink-0" />
            <h2 className="text-xl font-bold">Approve Payment</h2>
          </div>
          <p className="text-[17px] text-[#1c1c1e]">
            Order at <strong>{pendingApproval.shopName}</strong> costs{" "}
            <strong>₹{pendingApproval.amountInr}</strong>, above your ₹
            {session?.spendLimitInr ?? 500} limit.
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => handleApprovalDecision("approve")}
              disabled={isProcessing}
              className="pressable rounded-full bg-black py-3 text-base font-semibold text-white disabled:opacity-40"
            >
              Approve
            </button>
            <button
              type="button"
              onClick={() => handleApprovalDecision("decline")}
              disabled={isProcessing}
              className="pressable rounded-full bg-[#e5e5ea] py-3 text-base font-semibold text-black disabled:opacity-40"
            >
              Decline
            </button>
          </div>
        </section>
      )}

      {/* UPI Blink Card */}
      {upiBlinkPayment && (
        <UpiBlinkCard
          payment={upiBlinkPayment}
          busy={isProcessing}
          onConfirmPaid={(upiRef) => handleUpiBlinkResolve("approve", upiRef)}
          onCancel={() => handleUpiBlinkResolve("decline")}
        />
      )}

      {/* Payment Receipt Card */}
      {receipt && receipt.status === "success" && (
        <section
          aria-label="Order receipt"
          className="rise rounded-[22px] border border-[#34c759]/30 bg-white p-5 space-y-2 shadow-[0_2px_16px_rgba(0,0,0,0.04)]"
        >
          <div className="flex items-center gap-2 text-[#34c759]">
            <CheckCircle2 className="h-6 w-6" />
            <h2 className="text-xl font-bold text-black">Order Confirmed</h2>
          </div>
          <p className="text-[16px] text-black">
            <strong>{receipt.shopName}</strong> — Collect from shop
          </p>
          <p className="text-[16px] text-black">
            Paid: <strong>₹{receipt.amountInr}</strong>
            {receipt.upiRef ? ` · UTR: ${receipt.upiRef}` : " (Simulated)"}
          </p>
          <p className="text-[12px] text-[#6e6e73]">
            TXN: {receipt.id} · Order: {receipt.orderId}
          </p>
        </section>
      )}

      {/* Editable Order Summary */}
      {session && session.cart.length > 0 && (
        <section
          aria-label="Your order summary"
          className="rounded-[22px] border border-black/[0.04] bg-white p-5 space-y-4 shadow-[0_2px_16px_rgba(0,0,0,0.04)]"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-black">Your Order</h2>
            <span className="text-2xl font-bold tracking-tight text-black">₹{cartTotal}</span>
          </div>

          <ul className="divide-y divide-[#c6c6c8]/40">
            {session.cart.map((item) => (
              <li key={item.productId} className="flex items-center justify-between py-2.5">
                <div>
                  <p className="text-[16px] font-semibold text-black">{item.name}</p>
                  <p className="text-[12px] text-[#6e6e73]">
                    ₹{item.priceInr} / {item.unit}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={`Decrease ${item.name} quantity`}
                    onClick={() => handleCartDelta(item.productId, -1)}
                    className="pressable flex size-8 items-center justify-center rounded-full bg-[#e5e5ea] text-black"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-6 text-center text-[15px] font-bold">{item.quantity}</span>
                  <button
                    type="button"
                    aria-label={`Increase ${item.name} quantity`}
                    onClick={() => handleCartDelta(item.productId, 1)}
                    className="pressable flex size-8 items-center justify-center rounded-full bg-[#e5e5ea] text-black"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>

          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => handlePayNow("upi_blink")}
              disabled={isProcessing}
              className="pressable w-full rounded-full bg-black py-3 text-[15px] font-semibold text-white disabled:opacity-40"
            >
              Pay via UPI Blink (GPay / PhonePe)
            </button>
            <button
              type="button"
              onClick={() => handlePayNow("simulated")}
              disabled={isProcessing}
              className="pressable w-full rounded-full bg-[#e5e5ea] py-3 text-[15px] font-semibold text-black disabled:opacity-40"
            >
              Simulated Pay ₹{cartTotal}
            </button>
          </div>
        </section>
      )}

      {/* Nearby Shops Grouped List */}
      <section aria-label="Nearby shops" className="space-y-1.5">
        <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[#6e6e73]">
          Nearby Agents
        </p>
        <div className="divide-y divide-[#c6c6c8]/40 rounded-[18px] border border-black/[0.04] bg-white shadow-[0_2px_12px_rgba(0,0,0,0.03)]">
          {shops.map((shop) => {
            const isSelected = session?.selectedShopId === shop.id;
            const bot = getShopBot(shop.id);
            return (
              <button
                key={shop.id}
                type="button"
                onClick={() => handleUtterance(shop.name, 1.0)}
                className={`pressable flex w-full items-center gap-3 px-4 py-3 text-left transition first:rounded-t-[18px] last:rounded-b-[18px] ${
                  isSelected ? "bg-[#f5f5f7]" : ""
                }`}
              >
                <Bot
                  color={bot.color}
                  shape={bot.shape}
                  size={36}
                  mood={isSelected ? "awake" : "idle"}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold text-black">{shop.name}</p>
                  <p className="truncate text-[12px] text-[#6e6e73]">{shop.address}</p>
                </div>
                <span className="flex items-center gap-1 text-[13px] font-medium text-[#6e6e73]">
                  {shop.distanceMeters ?? 0} m
                  <Navigation size={11} fill="currentColor" className="rotate-12 text-black" />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Sticky Bottom Frosted Voice Dock */}
      {!pendingApproval && !upiBlinkPayment && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-black/[0.06] bg-white/85 px-4 py-3 backdrop-blur-xl">
          <div className="mx-auto max-w-xl space-y-2">
            {showTypeFallback && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!typedInput.trim()) return;
                  handleUtterance(typedInput, 1.0);
                  setTypedInput("");
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={typedInput}
                  onChange={(e) => setTypedInput(e.target.value)}
                  placeholder='e.g. "Mujhe two milk packets aur one bread chahiye"'
                  className="flex-1 rounded-full border border-[#c6c6c8] bg-[#f5f5f7] px-4 py-2 text-[15px] text-black placeholder:text-[#6e6e73]"
                />
                <button
                  type="submit"
                  aria-label="Send message"
                  className="pressable flex size-10 items-center justify-center rounded-full bg-black text-white"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
            )}

            <div className="flex items-center justify-center gap-3">
              <div className="relative flex flex-1 items-center justify-center">
                {isListening && (
                  <span className="loop-pulse absolute h-12 w-48 rounded-full border-2 border-[#ff3b30]/40" />
                )}
                <button
                  type="button"
                  onClick={startListening}
                  disabled={isProcessing}
                  aria-label={isListening ? "Stop listening" : "Tap to speak to Air Saathi"}
                  className={`pressable relative flex w-full max-w-xs items-center justify-center gap-2.5 rounded-full py-3.5 text-[16px] font-semibold shadow-[0_4px_16px_rgba(0,0,0,0.14)] ${
                    isListening ? "bg-[#ff3b30] text-white" : "bg-black text-white"
                  } disabled:opacity-50`}
                >
                  {isListening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                  {isProcessing ? "Thinking..." : isListening ? "Listening..." : "Tap & Speak"}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowTypeFallback((v) => !v)}
                aria-label={showTypeFallback ? "Hide keyboard" : "Type instead"}
                className={`pressable flex size-12 items-center justify-center rounded-full ${
                  showTypeFallback ? "bg-black text-white" : "bg-[#e5e5ea] text-black"
                }`}
              >
                <Keyboard className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {showSettings && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-[22px] bg-white p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-black">Demo Settings</h2>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                aria-label="Close settings"
                className="pressable flex size-8 items-center justify-center rounded-full bg-[#e5e5ea] text-black"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label htmlFor="spend-limit" className="block text-sm font-semibold text-[#6e6e73]">
                Spending Limit (₹)
              </label>
              <div className="flex gap-2">
                <input
                  id="spend-limit"
                  type="number"
                  value={limitInput}
                  onChange={(e) => setLimitInput(e.target.value)}
                  className="flex-1 rounded-full border border-[#c6c6c8] bg-[#f5f5f7] px-4 py-2 text-lg text-black"
                />
                <button
                  type="button"
                  onClick={() => handleSaveLimit(Number(limitInput || 500))}
                  className="pressable rounded-full bg-black px-5 py-2 text-sm font-semibold text-white"
                >
                  Save
                </button>
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleSaveLimit(80)}
                  className="pressable rounded-full bg-[#e5e5ea] px-3.5 py-1.5 text-xs font-semibold text-black"
                >
                  Demo Over-Limit (₹80)
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveLimit(500)}
                  className="pressable rounded-full bg-[#e5e5ea] px-3.5 py-1.5 text-xs font-semibold text-black"
                >
                  Default (₹500)
                </button>
              </div>
            </div>

            <GestureControl
              enabled={gesturesEnabled}
              status={gestureStatus}
              onEnable={enableSpatialGestures}
            />

            <div className="border-t border-[#c6c6c8]/50 pt-4">
              <button
                type="button"
                onClick={handleResetDemo}
                className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-[#ff3b30]/10 py-3 text-sm font-semibold text-[#ff3b30]"
              >
                <RefreshCw className="h-4 w-4" /> Reset Demo Seed Data
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
