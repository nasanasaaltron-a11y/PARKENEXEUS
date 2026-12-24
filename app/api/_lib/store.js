import { createStore } from "../../../backend/src/store.js";
import facilities from "../../../backend/data/facilities.json" with { type: "json" };
import demoFacilities from "../../../backend/data/facilities.demo.json" with { type: "json" };
import authorizations from "../../../backend/data/authorizations.json" with { type: "json" };

// One immutable in-memory snapshot per server process. Static JSON imports ensure
// Vercel serverless bundles always include the snapshot data without fs path issues.
const store = createStore({ facilities, demoFacilities, authorizations });
export { store };
