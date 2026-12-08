import { timingSafeEqual } from "node:crypto";
import { type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { type FeedListing, zillowFeedXml } from "@/lib/syndication";
import { listingPhotoUrl } from "@/lib/listings";
import { appUrl } from "@/lib/integrations/email";
import { PRODUCT_NAME } from "@/lib/config";

/**
 * The Zillow Rental Network pulls this feed of opted-in, published listings.
 * Give Zillow the URL with ?key=<ZILLOW_FEED_KEY>; anyone without it gets 404.
 */
export async function GET(request: NextRequest) {
  const key = process.env.ZILLOW_FEED_KEY;
  const given = request.nextUrl.searchParams.get("key") ?? "";
  if (!key || given.length !== key.length || !timingSafeEqual(Buffer.from(given), Buffer.from(key))) {
    return new Response("Not found", { status: 404 });
  }
  const { data, error } = await createAdminClient().rpc("syndication_feed");
  if (error) return new Response("Feed unavailable", { status: 503 });
  const xml = zillowFeedXml((data ?? []) as FeedListing[], { appUrl: appUrl(), photoUrl: listingPhotoUrl, companyName: PRODUCT_NAME });
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" } });
}
