// Where Cloudflare starts the app. Calls under /api/ go to the store; everything else is a file in web/.
export { Store } from "./store.js";

export default {
  async fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    return env.STORE.get(env.STORE.idFromName("main")).fetch(request);
  },
};
