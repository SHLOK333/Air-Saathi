import { NextRequest, NextResponse } from "next/server";
import {
  getOrCreateSession,
  getOrderById,
  getPaymentById,
  listOrders,
  listPayments,
  saveSession,
} from "@/lib/db";
import {
  assertPaymentConfiguration,
  initiateSimulatedPayment,
  PaymentConfigurationError,
  resolvePaymentApproval,
} from "@/lib/payments";

export async function GET(req: NextRequest) {
  try {
    assertPaymentConfiguration();
    const { searchParams } = new URL(req.url);
    const paymentId = searchParams.get("paymentId");
    if (paymentId) {
      const payment = await getPaymentById(paymentId);
      if (!payment) {
        return NextResponse.json({ error: "Payment not found" }, { status: 404 });
      }
      const order = await getOrderById(payment.orderId);
      return NextResponse.json({ payment, order });
    }

    const [payments, orders] = await Promise.all([listPayments(), listOrders()]);
    return NextResponse.json({ payments, orders });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Payment error" },
      { status: err instanceof PaymentConfigurationError ? 503 : 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body.action || "initiate");

    if (action === "approve" || action === "decline") {
      const paymentId = String(body.paymentId || "");
      const approvalToken = String(body.approvalToken || "");
      const sessionId = String(body.sessionId || "default-session");
      const upiRef = body.upiRef ? String(body.upiRef) : undefined;

      const payment = await resolvePaymentApproval({
        paymentId,
        approvalToken,
        decision: action,
        upiRef,
      });

      const session = await getOrCreateSession(sessionId);
      if (payment.status === "success") {
        session.stage = "DONE";
        session.cart = [];
        session.lastOrderId = payment.orderId;
      } else if (payment.status === "failed") {
        session.stage = "ORDERING";
      }
      await saveSession(session);

      return NextResponse.json({ payment, session });
    }

    // Initiate payment directly (e.g. from Pay or UPI Blink button)
    const sessionId = String(body.sessionId || "default-session");
    const session = await getOrCreateSession(sessionId);
    const idempotencyKey = String(body.idempotencyKey || `${sessionId}-${Date.now()}`);
    const mode = body.mode === "upi_blink" ? "upi_blink" : "simulated";

    if (!session.selectedShopId || session.cart.length === 0) {
      return NextResponse.json({ error: "No active cart to pay for" }, { status: 400 });
    }

    const { order, payment } = await initiateSimulatedPayment({
      sessionId,
      shopId: session.selectedShopId,
      items: session.cart,
      spendLimitInr: session.spendLimitInr,
      idempotencyKey,
      mode,
    });

    session.lastOrderId = order.id;
    if (payment.requiresApproval && payment.status === "pending") {
      session.stage = "PAYMENT";
    } else if (payment.status === "success") {
      session.stage = "DONE";
      session.cart = [];
    }
    await saveSession(session);

    return NextResponse.json({ order, payment, session });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Payment error" },
      { status: err instanceof PaymentConfigurationError ? 503 : 500 }
    );
  }
}
