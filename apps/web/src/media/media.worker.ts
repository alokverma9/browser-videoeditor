import { MediaWorkerHandler } from "./worker-handler.js";

const handler = new MediaWorkerHandler();

self.addEventListener("message", (event: MessageEvent<unknown>) => {
  void handler.handleMessage(event.data).then((response) => {
    self.postMessage(response);
  });
});
