import { NextRequest, NextResponse } from "next/server";
import { runAgentTurn } from "@/lib/agent";
import { getOrCreateSession, saveSession } from "@/lib/db";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get("sessionId") || "default-session";
  const session = await getOrCreateSession(sessionId);
  return NextResponse.json({ session });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const sessionId = String(body.sessionId || "default-session");

    // Direct UI actions: update spend limit, update cart item qty, or reset session
    if (body.action === "set_spend_limit") {
      const session = await getOrCreateSession(sessionId);
      const limit = Number(body.spendLimitInr);
      if (!Number.isNaN(limit) && limit >= 10) {
        session.spendLimitInr = limit;
        await saveSession(session);
      }
      return NextResponse.json({ session });
    }

    if (body.action === "update_cart") {
      const session = await getOrCreateSession(sessionId);
      const productId = String(body.productId || "");
      const delta = Number(body.delta || 0);
      const item = session.cart.find((c) => c.productId === productId);
      if (item) {
        item.quantity += delta;
        if (item.quantity <= 0) {
          session.cart = session.cart.filter((c) => c.productId !== productId);
        }
        await saveSession(session);
      }
      return NextResponse.json({ session });
    }

    if (body.action === "select_shop") {
      const session = await getOrCreateSession(sessionId);
      session.selectedShopId = String(body.shopId || "");
      session.stage = "ORDERING";
      await saveSession(session);
      return NextResponse.json({ session });
    }

    if (body.action === "reset_session") {
      const session = await getOrCreateSession(sessionId);
      session.stage = "IDLE";
      session.cart = [];
      session.selectedShopId = null;
      await saveSession(session);
      return NextResponse.json({ session });
    }

    const utterance = String(body.utterance || "").trim();
    if (!utterance) {
      return NextResponse.json({ error: "Missing utterance" }, { status: 400 });
    }

    const lat = typeof body.lat === "number" ? body.lat : undefined;
    const lng = typeof body.lng === "number" ? body.lng : undefined;
    if (
      process.env.NODE_ENV === "production" &&
      (lat === undefined || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng) ||
        lat < -90 || lat > 90 || lng < -180 || lng > 180)
    ) {
      return NextResponse.json(
        { error: "Valid current coordinates are required for nearby shopping" },
        { status: 400 }
      );
    }

    const result = await runAgentTurn({ sessionId, utterance, lat, lng });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Agent error" },
      { status: 500 }
    );
  }
}
