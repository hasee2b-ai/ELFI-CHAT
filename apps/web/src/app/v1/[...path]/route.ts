import {
  relayRequest,
  remoteRelayConfig,
} from "../../../features/auth/remote-relay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const config = remoteRelayConfig(process.env);
  if (!config) return new Response(null, { status: 404 });
  return relayRequest(request, config);
}

export const POST = GET;
