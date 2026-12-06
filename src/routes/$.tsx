import { createFileRoute } from "@tanstack/react-router";
import App from "@/app/App";

// Single splat route: all URLs mount the pure React SPA, which uses
// react-router-dom internally. SSR is disabled so no browser globals
// touch the server.
export const Route = createFileRoute("/$")({
  ssr: false,
  component: App,
});
