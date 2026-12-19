import { loadStore } from "../../../api/src/store.js";

// One immutable in-memory snapshot per server process. The source files contain
// no public licensed records yet; synthetic records are opt-in only.
const store = loadStore();
export { store };
