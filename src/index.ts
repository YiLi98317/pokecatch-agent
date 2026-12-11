import { chooseAction } from "./core/decision-engine.js";
import type { GameState } from "./core/types.js";

const initialState: GameState = {};
const action = chooseAction(initialState);

console.log(JSON.stringify({ mode: "dry-run", state: initialState, action }, null, 2));
