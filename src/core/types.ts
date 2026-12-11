export type AgentAction =
  | { type: "wait"; reason: string }
  | { type: "inspect" }
  | { type: "navigate"; destination: string }
  | { type: "battle"; move?: string }
  | { type: "catch"; ball?: string };

export interface GameState {
  location?: string;
  currency?: number;
  progression?: {
    region?: string;
    chapter?: number;
    step?: number;
    totalSteps?: number;
    percent?: number;
  };
  pokedex?: {
    registered?: number;
    total?: number;
  };
  observedLevels?: number[];
  environment?: {
    weather?: string;
    timeOfDay?: string;
  };
  player?: {
    health?: number;
    maxHealth?: number;
  };
  battle?: {
    active: boolean;
    opponent?: string;
    opponentHealth?: number;
    opponentMaxHealth?: number;
  };
  inventory?: Record<string, number>;
  capturedSpecies?: string[];
}
