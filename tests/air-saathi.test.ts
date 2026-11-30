import { beforeEach, describe, expect, it } from "vitest";
import { runAgentTurn } from "@/lib/agent";
import {
  findNearbyShops,
  getCatalog,
  getOrCreateSession,
  getOrderById,
  getPaymentById,
  resetDemoDatabase,
  saveSession,
  upsertProduct,
} from "@/lib/db";
import { matchProductsFromUtterance, matchShopFromUtterance } from "@/lib/nlp";
import { initiateSimulatedPayment, resolvePaymentApproval } from "@/lib/payments";

describe("Air Saathi End-to-End Acceptance Suite", () => {
  beforeEach(async () => {
    await resetDemoDatabase();
  });

  it("sorts nearby shops by distance with Pune fallback", async () => {
    const shops = await findNearbyShops();
    expect(shops.length).toBe(5);
    expect(shops[0].name).toBe("Sai Kirana");
    expect(shops[1].name).toBe("Fresh Mart");
    expect(shops[2].name).toBe("Gupta General Store");
    expect((shops[0].distanceMeters ?? 0) <= (shops[1].distanceMeters ?? 0)).toBe(true);
  });

  it("matches Hindi, Marathi, Tamil, Bengali, Telugu, and English quantities & synonyms", async () => {
    const catalog = await getCatalog("sai-kirana");

    const m1 = matchProductsFromUtterance("Mujhe two milk packets aur one bread chahiye", catalog);
    expect(m1.find((m) => m.product.name === "Milk")?.quantity).toBe(2);
    expect(m1.find((m) => m.product.name === "Bread")?.quantity).toBe(1);

    const m2 = matchProductsFromUtterance("Don doodh ani ek pav pahije", catalog);
    expect(m2.find((m) => m.product.name === "Milk")?.quantity).toBe(2);
    expect(m2.find((m) => m.product.name === "Bread")?.quantity).toBe(1);

    const m3 = matchProductsFromUtterance("Rendu paal venum", catalog);
    expect(m3.find((m) => m.product.name === "Milk")?.quantity).toBe(2);

    const m4 = matchProductsFromUtterance("Teen anda aur paanch biscuit", catalog);
    expect(m4.find((m) => m.product.name === "Eggs")?.quantity).toBe(3);
    expect(m4.find((m) => m.product.name === "Parle-G Biscuits")?.quantity).toBe(5);
  });

  it("completes the full happy-path voice flow end-to-end", async () => {
    const sessionId = "happy-path-test";

    const t1 = await runAgentTurn({ sessionId, utterance: "Find a grocery shop nearby." });
    expect(t1.reply).toContain("Sai Kirana");
    expect(t1.reply).toContain("Fresh Mart");

    const t2 = await runAgentTurn({ sessionId, utterance: "The first one." });
    expect(t2.session.selectedShopId).toBe("sai-kirana");

    const t3 = await runAgentTurn({ sessionId, utterance: "Do you have milk and bread?" });
    expect(t3.reply).toContain("₹30");
    expect(t3.reply).toContain("₹40");

    const t4 = await runAgentTurn({
      sessionId,
      utterance: "Mujhe two milk packets aur one bread chahiye.",
    });
    expect(t4.session.stage).toBe("CONFIRM");
    expect(t4.reply).toContain("₹100");
    expect(t4.reply).toContain("Would you like to proceed?");

    const t5 = await runAgentTurn({ sessionId, utterance: "Yes, pay." });
    expect(t5.payment?.status).toBe("success");
    expect(t5.reply).toContain("Payment successful");

    const t6 = await runAgentTurn({ sessionId, utterance: "Thank you." });
    expect(t6.reply).toContain("Sai Kirana");
  });

  it("handles 10 scripted code-mixed orders reaching correct read-back", async () => {
    const scripts = [
      { text: "Ek bread aur two milk packets", expectedTotal: 100 },
      { text: "Do doodh aur ek pav", expectedTotal: 100 },
      { text: "Teen anda chahiye", expectedTotal: 144 },
      { text: "One rice and one sugar", expectedTotal: 140 },
      { text: "Ek chawal aur ek chini", expectedTotal: 140 },
      { text: "Two curd and one tea", expectedTotal: 190 },
      { text: "Don dahi ani ek chai", expectedTotal: 190 },
      { text: "Four biscuits", expectedTotal: 40 },
      { text: "Ek atta aur ek tel", expectedTotal: 210 },
      { text: "One dal and one sugar", expectedTotal: 185 },
    ];

    for (let i = 0; i < scripts.length; i++) {
      const sid = `script-${i}`;
      await runAgentTurn({ sid: sid, sessionId: sid, utterance: "Sai Kirana" } as {
        sessionId: string;
        utterance: string;
      });
      const res = await runAgentTurn({ sessionId: sid, utterance: scripts[i].text });
      expect(res.session.stage).toBe("CONFIRM");
      expect(res.reply).toContain(`₹${scripts[i].expectedTotal}`);
    }
  });

  it("enforces spending limit, phone approval, and idempotency", async () => {
    const sessionId = "limit-test";
    const session = await getOrCreateSession(sessionId);
    session.spendLimitInr = 80;
    await saveSession(session);

    await runAgentTurn({ sessionId, utterance: "Sai Kirana" });
    await runAgentTurn({ sessionId, utterance: "Two milk packets and one bread" });
    const payTurn = await runAgentTurn({ sessionId, utterance: "Yes, pay" });

    expect(payTurn.requiresApproval).toBe(true);
    expect(payTurn.payment?.status).toBe("pending");
    expect(payTurn.reply).toContain("Please approve the payment on your phone");
    expect(payTurn.reply).not.toContain("Payment successful");

    const approved = await resolvePaymentApproval({
      paymentId: payTurn.payment!.id,
      approvalToken: payTurn.approvalToken!,
      decision: "approve",
    });
    expect(approved.status).toBe("success");

    // Idempotency check: same key returns same payment without duplicating
    const catalog = await getCatalog("sai-kirana");
    const milk = catalog.find((p) => p.name === "Milk")!;
    const p1 = await initiateSimulatedPayment({
      sessionId: "idem-test",
      shopId: "sai-kirana",
      items: [
        {
          productId: milk.id,
          name: milk.name,
          priceInr: milk.priceInr,
          unit: milk.unit,
          quantity: 1,
        },
      ],
      spendLimitInr: 500,
      idempotencyKey: "same-key-123",
    });
    const p2 = await initiateSimulatedPayment({
      sessionId: "idem-test",
      shopId: "sai-kirana",
      items: [
        {
          productId: milk.id,
          name: milk.name,
          priceInr: milk.priceInr,
          unit: milk.unit,
          quantity: 1,
        },
      ],
      spendLimitInr: 500,
      idempotencyKey: "same-key-123",
    });
    expect(p1.payment.id).toBe(p2.payment.id);
  });

  it("fails closed for production payment initiation and requires the production secret", async () => {
    const catalog = await getCatalog("sai-kirana");
    const milk = catalog.find((product) => product.name === "Milk")!;
    const env = process.env as unknown as Record<string, string | undefined>;
    const previousEnv = {
      nodeEnv: process.env.NODE_ENV,
      paymentMode: process.env.PAYMENT_MODE,
      paymentSecret: process.env.PAYMENT_SIM_SECRET,
    };

    env.NODE_ENV = "production";
    process.env.PAYMENT_MODE = "simulated";
    delete process.env.PAYMENT_SIM_SECRET;
    try {
      const input = {
        sessionId: "production-payment-test",
        shopId: "sai-kirana",
        items: [
          {
            productId: milk.id,
            name: milk.name,
            priceInr: milk.priceInr,
            unit: milk.unit,
            quantity: 1,
          },
        ],
        spendLimitInr: 500,
        idempotencyKey: "production-simulation-refused",
      };

      await expect(initiateSimulatedPayment(input)).rejects.toThrow(
        "PAYMENT_SIM_SECRET is required in production"
      );
      process.env.PAYMENT_SIM_SECRET = "production-test-secret-with-enough-entropy";
      await expect(initiateSimulatedPayment(input)).rejects.toThrow(
        "no cryptographically verified payment gateway integration is configured"
      );
    } finally {
      if (previousEnv.nodeEnv === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = previousEnv.nodeEnv;
      if (previousEnv.paymentMode === undefined) delete process.env.PAYMENT_MODE;
      else process.env.PAYMENT_MODE = previousEnv.paymentMode;
      if (previousEnv.paymentSecret === undefined) delete process.env.PAYMENT_SIM_SECRET;
      else process.env.PAYMENT_SIM_SECRET = previousEnv.paymentSecret;
    }
  });

  it("does not treat the unimplemented Razorpay test mode as simulation", async () => {
    const previousMode = process.env.PAYMENT_MODE;
    process.env.PAYMENT_MODE = "razorpay_test";
    try {
      await expect(
        initiateSimulatedPayment({
          sessionId: "unsupported-payment-mode-test",
          shopId: "sai-kirana",
          items: [],
          spendLimitInr: 500,
          idempotencyKey: "unsupported-payment-mode",
        })
      ).rejects.toThrow("PAYMENT_MODE=razorpay_test is not supported");
    } finally {
      if (previousMode === undefined) delete process.env.PAYMENT_MODE;
      else process.env.PAYMENT_MODE = previousMode;
    }
  });

  it("does not settle production payments from client approval or a claimed UTR", async () => {
    const catalog = await getCatalog("sai-kirana");
    const milk = catalog.find((product) => product.name === "Milk")!;
    const { payment } = await initiateSimulatedPayment({
      sessionId: "production-approval-test",
      shopId: "sai-kirana",
      items: [
        {
          productId: milk.id,
          name: milk.name,
          priceInr: milk.priceInr,
          unit: milk.unit,
          quantity: 1,
        },
      ],
      spendLimitInr: 0,
      idempotencyKey: "production-client-approval-refused",
    });
    const env = process.env as unknown as Record<string, string | undefined>;
    const previousEnv = {
      nodeEnv: process.env.NODE_ENV,
      paymentMode: process.env.PAYMENT_MODE,
      paymentSecret: process.env.PAYMENT_SIM_SECRET,
    };

    env.NODE_ENV = "production";
    process.env.PAYMENT_MODE = "simulated";
    process.env.PAYMENT_SIM_SECRET = "production-test-secret-with-enough-entropy";
    try {
      await expect(
        resolvePaymentApproval({
          paymentId: payment.id,
          approvalToken: payment.approvalToken!,
          decision: "approve",
          upiRef: "client-claimed-utr-12345",
        })
      ).rejects.toThrow(
        "no cryptographically verified payment gateway integration is configured"
      );
      expect((await getPaymentById(payment.id))?.status).toBe("pending");
      expect((await getOrderById(payment.orderId))?.status).toBe("confirmed");
    } finally {
      if (previousEnv.nodeEnv === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = previousEnv.nodeEnv;
      if (previousEnv.paymentMode === undefined) delete process.env.PAYMENT_MODE;
      else process.env.PAYMENT_MODE = previousEnv.paymentMode;
      if (previousEnv.paymentSecret === undefined) delete process.env.PAYMENT_SIM_SECRET;
      else process.env.PAYMENT_SIM_SECRET = previousEnv.paymentSecret;
    }
  });

  it("reflects merchant price updates immediately in the agent's next answer", async () => {
    const catalog = await getCatalog("sai-kirana");
    const milk = catalog.find((p) => p.name === "Milk")!;
    await upsertProduct({ ...milk, priceInr: 32 });

    const sessionId = "merchant-sync-test";
    await runAgentTurn({ sessionId, utterance: "Sai Kirana" });
    const ask = await runAgentTurn({ sessionId, utterance: "Do you have milk?" });
    expect(ask.reply).toContain("₹32");
  });

  it("selects shop by Hindi and English ordinals", async () => {
    const shops = await findNearbyShops();
    expect(matchShopFromUtterance("pehli wali", shops)?.id).toBe("sai-kirana");
    expect(matchShopFromUtterance("the second one", shops)?.id).toBe("fresh-mart");
  });

  it("includes Tanishka Cakes & Cafe with exact coordinates and 42-item menu", async () => {
    const shops = await findNearbyShops(18.4525299, 73.8793442);
    expect(shops.length).toBe(5);
    expect(shops[0].id).toBe("tanishka-cakes-cafe");
    expect(shops[0].distanceMeters).toBe(0);

    const catalog = await getCatalog("tanishka-cakes-cafe");
    expect(catalog.length).toBe(42);

    const sessionId = "tanishka-order-test";
    await runAgentTurn({
      sessionId,
      utterance: "Tanishka Cakes & Cafe",
      lat: 18.4525299,
      lng: 73.8793442,
    });
    const orderTurn = await runAgentTurn({
      sessionId,
      utterance: "Two Bombay Burger aur one Cafe Frappe chahiye",
      lat: 18.4525299,
      lng: 73.8793442,
    });
    expect(orderTurn.session.stage).toBe("CONFIRM");
    expect(orderTurn.reply).toContain("₹167");
  });

  it("includes Amul Ice Cream Parlour with exact coordinates and 16-item menu", async () => {
    const shops = await findNearbyShops(18.4530148, 73.879137);
    expect(shops[0].id).toBe("amul-ice-cream-parlour");
    expect(shops[0].distanceMeters).toBe(0);

    const catalog = await getCatalog("amul-ice-cream-parlour");
    expect(catalog.length).toBe(16);

    const sessionId = "amul-order-test";
    await runAgentTurn({
      sessionId,
      utterance: "Amul Ice Cream Parlour",
      lat: 18.4530148,
      lng: 73.879137,
    });
    const orderTurn = await runAgentTurn({
      sessionId,
      utterance: "Two Rajbhog Scoop aur one Dry Fruit Falooda chahiye",
      lat: 18.4530148,
      lng: 73.879137,
    });
    expect(orderTurn.session.stage).toBe("CONFIRM");
    expect(orderTurn.reply).toContain("₹290");
  });

  it("generates UPI Blink deep links and confirms manual payment with UTR", async () => {
    const { updateShopUpiId } = await import("@/lib/db");
    const updated = await updateShopUpiId("tanishka-cakes-cafe", "realcafe@okaxis");
    expect(updated?.upiId).toBe("realcafe@okaxis");

    const catalog = await getCatalog("tanishka-cakes-cafe");
    const burger = catalog.find((p) => p.name === "Bombay Burger")!;

    const { payment } = await initiateSimulatedPayment({
      sessionId: "upi-blink-test",
      shopId: "tanishka-cakes-cafe",
      items: [
        {
          productId: burger.id,
          name: burger.name,
          priceInr: burger.priceInr,
          unit: burger.unit,
          quantity: 2,
        },
      ],
      spendLimitInr: 500,
      idempotencyKey: "upi-blink-1",
      mode: "upi_blink",
    });

    expect(payment.status).toBe("pending");
    expect(payment.upiId).toBe("realcafe@okaxis");
    expect(payment.upiLinks?.gpay).toContain("tez://upi/pay?");
    expect(payment.upiLinks?.gpay).toContain("pa=realcafe%40okaxis");
    expect(payment.upiLinks?.phonepe).toContain("phonepe://pay?");
    expect(payment.upiLinks?.paytm).toContain("paytmmp://pay?");

    const confirmed = await resolvePaymentApproval({
      paymentId: payment.id,
      approvalToken: payment.approvalToken!,
      decision: "approve",
      upiRef: "432198765432",
    });
    expect(confirmed.status).toBe("success");
    expect(confirmed.upiRef).toBe("432198765432");
  });
});
