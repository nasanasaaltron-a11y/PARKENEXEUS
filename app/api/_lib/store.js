import { loadStore } from "../../../backend/src/store.js";

// One immutable in-memory snapshot per server process. Synthetic records are opt-in.
const store = loadStore();
export { store };
