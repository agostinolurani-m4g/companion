/// <reference lib="webworker" />
import { createPanoramaEngine, type EngineIn, type EngineOut } from "./panorama-engine";

const engine = createPanoramaEngine((m: EngineOut) => self.postMessage(m));
self.onmessage = (ev: MessageEvent<EngineIn>) => engine.handle(ev.data);
