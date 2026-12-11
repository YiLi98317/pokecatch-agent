import type { AgentAction, GameState } from "./types.js";

/**
 * Pure strategy layer. Browser access belongs in an adapter; this function
 * should remain deterministic and easy to test with recorded game states.
 */
export function chooseAction(state: GameState): AgentAction {
  if (state.battle?.active) {
    const opponentHealth = state.battle.opponentHealth;
    if (opponentHealth !== undefined && opponentHealth <= 1) {
      const balls = state.inventory?.pokeball ?? 0;
      if (balls > 0) return { type: "catch", ball: "pokeball" };
    }

    return { type: "battle" };
  }

  return { type: "inspect" };
}
