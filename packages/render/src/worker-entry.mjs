// Worker bootstrap: enables TypeScript in the worker thread, then loads the render worker.
import { register } from "tsx/esm/api";

register();
await import("./worker.ts");
