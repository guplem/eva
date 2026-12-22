import { type Page, type WebSocketRoute } from "@playwright/test";

// Fake core events on the live socket.

/** Passes the event stream through, and keeps each connection so a test can drop it. */
export async function routeEvents(page: Page): Promise<WebSocketRoute[]> {
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/api\/events(\?devices)?$/, (socket) => {
    socket.connectToServer();
    sockets.push(socket);
  });
  return sockets;
}
