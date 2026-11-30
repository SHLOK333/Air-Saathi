import crypto from "crypto";
import {
  createOrder,
  findPaymentByIdempotencyKey,
  getOrderById,
  getPaymentById,
  getShopById,
  savePayment,
  updateOrderStatus,
} from "./db";
import { CartItem, Order, Payment } from "./types";
import { buildUpiLinks } from "./upi";

const DEV_PAYMENT_SECRET = "air-saathi-dev-sim-secret-do-not-use-in-prod";

export class PaymentConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentConfigurationError";
  }
}

function getPaymentSecret(): string {
  const secret = process.env.PAYMENT_SIM_SECRET;
  if (secret?.trim()) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new PaymentConfigurationError("PAYMENT_SIM_SECRET is required in production.");
  }
  return DEV_PAYMENT_SECRET;
}

export function assertPaymentConfiguration(): void {
  if (process.env.NODE_ENV === "production") {
    getPaymentSecret();
    throw new PaymentConfigurationError(
      "Production payments are disabled: no cryptographically verified payment gateway integration is configured."
    );
  }

  const configuredMode = process.env.PAYMENT_MODE;
  if (configuredMode && configuredMode !== "simulated") {
    throw new PaymentConfigurationError(
      `PAYMENT_MODE=${configuredMode} is not supported; only development/test simulation is available.`
    );
  }
}

export function signApprovalToken(paymentId: string, orderId: string, amountInr: number): string {
  const payload = `${paymentId}:${orderId}:${amountInr}`;
  return crypto.createHmac("sha256", getPaymentSecret()).update(payload).digest("hex");
}

export function verifyApprovalToken(
  token: string,
  paymentId: string,
  orderId: string,
  amountInr: number
): boolean {
  if (!/^[a-f0-9]{64}$/i.test(token)) return false;
  const expected = signApprovalToken(paymentId, orderId, amountInr);
  const a = Buffer.from(token, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function computeCartTotal(items: CartItem[]): number {
  return items.reduce((sum, item) => sum + item.priceInr * item.quantity, 0);
}

export interface InitiatePaymentInput {
  sessionId: string;
  shopId: string;
  items: CartItem[];
  spendLimitInr: number;
  idempotencyKey: string;
  mode?: "simulated" | "upi_blink";
}

export async function initiateSimulatedPayment(input: InitiatePaymentInput): Promise<{
  order: Order;
  payment: Payment;
}> {
  assertPaymentConfiguration();

  // Idempotency check: duplicate payment taps must return the existing payment
  const existing = await findPaymentByIdempotencyKey(input.idempotencyKey);
  if (existing) {
    const existingOrder = await getOrderById(existing.orderId);
    if (existingOrder) {
      return { order: existingOrder, payment: existing };
    }
  }

  const shop = await getShopById(input.shopId);
  const shopName = shop?.name ?? "Kirana Store";
  const upiId = shop?.upiId ?? "airsaathi@okaxis";
  const totalInr = computeCartTotal(input.items);

  if (totalInr <= 0 || input.items.length === 0) {
    throw new Error("Cannot create payment for an empty order.");
  }

  const now = new Date().toISOString();
  const orderId = `ORD-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString("hex")
    .toUpperCase()}`;

  const order: Order = {
    id: orderId,
    sessionId: input.sessionId,
    shopId: input.shopId,
    shopName,
    items: input.items,
    totalInr,
    status: "confirmed",
    createdAt: now,
    updatedAt: now,
  };

  await createOrder(order);

  const paymentId = `PAY-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString("hex")
    .toUpperCase()}`;

  const isUpiBlink = input.mode === "upi_blink";
  const requiresApproval = isUpiBlink || totalInr > input.spendLimitInr;
  const upiLinks = buildUpiLinks({ upiId, shopName, amountInr: totalInr, orderId });

  // Step 1: created
  const payment: Payment = {
    id: paymentId,
    orderId,
    shopId: input.shopId,
    shopName,
    upiId,
    upiLinks,
    amountInr: totalInr,
    status: "created",
    idempotencyKey: input.idempotencyKey,
    requiresApproval,
    approvalToken: requiresApproval ? signApprovalToken(paymentId, orderId, totalInr) : undefined,
    createdAt: now,
    updatedAt: now,
  };
  await savePayment(payment);

  // Step 2: transition to pending
  payment.status = "pending";
  payment.updatedAt = new Date().toISOString();
  await savePayment(payment);

  if (requiresApproval) {
    // In development/test simulation, keep higher-value or UPI Blink payments pending.
    return { order, payment };
  }

  // Development/test simulation only: this is not provider-verified settlement.
  payment.status = "success";
  payment.updatedAt = new Date().toISOString();
  await savePayment(payment);
  await updateOrderStatus(orderId, "new");

  return { order, payment };
}

export async function resolvePaymentApproval(input: {
  paymentId: string;
  approvalToken: string;
  decision: "approve" | "decline";
  upiRef?: string;
}): Promise<Payment> {
  assertPaymentConfiguration();

  const payment = await getPaymentById(input.paymentId);
  if (!payment) {
    throw new Error("Payment not found.");
  }

  if (payment.status === "success" || payment.status === "failed") {
    return payment;
  }

  const valid = verifyApprovalToken(
    input.approvalToken,
    payment.id,
    payment.orderId,
    payment.amountInr
  );
  if (!valid) {
    throw new Error("Invalid approval token.");
  }

  payment.updatedAt = new Date().toISOString();

  if (input.decision === "decline") {
    payment.status = "failed";
    payment.failureReason = "Declined on phone approval screen.";
    await savePayment(payment);
    await updateOrderStatus(payment.orderId, "cancelled");
    return payment;
  }

  if (input.upiRef) {
    payment.upiRef = input.upiRef.trim();
  }
  payment.status = "success";
  await savePayment(payment);
  await updateOrderStatus(payment.orderId, "new");
  return payment;
}
