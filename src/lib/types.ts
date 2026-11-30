export type OrderStage =
  | "IDLE"
  | "DISCOVER"
  | "SELECT_SHOP"
  | "ORDERING"
  | "CONFIRM"
  | "PAYMENT"
  | "DONE";

export type SupportedLanguage =
  | "en-IN"
  | "hi-IN"
  | "mr-IN"
  | "ta-IN"
  | "bn-IN"
  | "te-IN";

export interface Shop {
  id: string;
  name: string;
  category: string;
  address: string;
  lat: number;
  lng: number;
  verified?: boolean;
  isDemo?: boolean;
  distanceMeters?: number;
  languages: SupportedLanguage[];
  greeting: string;
  upiId: string;
}

export interface Product {
  id: string;
  shopId: string;
  name: string;
  priceInr: number;
  unit: string;
  inStock: boolean;
  synonyms: string[];
  category: string;
}

export interface CartItem {
  productId: string;
  name: string;
  priceInr: number;
  unit: string;
  quantity: number;
}

export type OrderStatus = "draft" | "confirmed" | "new" | "ready" | "collected" | "cancelled";

export interface Order {
  id: string;
  sessionId: string;
  shopId: string;
  shopName: string;
  items: CartItem[];
  totalInr: number;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
}

export type PaymentStatus = "created" | "pending" | "success" | "failed";

export interface UpiLinks {
  generic: string;
  gpay: string;
  phonepe: string;
  paytm: string;
}

export interface Payment {
  id: string;
  orderId: string;
  shopId: string;
  shopName: string;
  upiId: string;
  upiLinks?: UpiLinks;
  upiRef?: string;
  amountInr: number;
  status: PaymentStatus;
  idempotencyKey: string;
  requiresApproval: boolean;
  approvalToken?: string;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionState {
  id: string;
  stage: OrderStage;
  language: SupportedLanguage;
  selectedShopId: string | null;
  cart: CartItem[];
  lastOrderId: string | null;
  spendLimitInr: number;
  updatedAt: string;
}

export interface AgentTurnResponse {
  reply: string;
  language: SupportedLanguage;
  session: SessionState;
  nearbyShops?: Shop[];
  catalog?: Product[];
  payment?: Payment;
  requiresApproval?: boolean;
  approvalToken?: string;
  provider: "claude" | "rule-fallback";
  toolCalls: string[];
}
