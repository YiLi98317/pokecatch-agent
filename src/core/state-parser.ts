import type { GameState } from "./types.js";

export interface PageObservation {
  url: string;
  title: string;
  visibleText: string;
}

/** Parses only explicit UI facts; unknown values remain undefined. */
export function parseGameState(observation: PageObservation): GameState {
  const text = observation.visibleText;
  const state: GameState = {};
  const location = findLocation(text);
  if (location) state.location = location;

  const currency = text.match(/([\d,]+)\s*₽/);
  if (currency?.[1]) state.currency = Number(currency[1].replaceAll(",", ""));

  const pokedex = text.match(/(?:图鉴|Pokédex)\s*(\d+)\s*\/\s*(\d+)/i);
  if (pokedex?.[1] && pokedex[2]) {
    state.pokedex = { registered: Number(pokedex[1]), total: Number(pokedex[2]) };
  }

  const progression = text.match(
    /(?:第(\d+)步\s*\/\s*共(\d+)步\s*[·•]\s*(\d+)%|Step\s*(\d+)\s*\/\s*(\d+)\s*[·•]\s*(\d+)%)/i,
  );
  if (progression) {
    const values = progression.slice(1).filter(Boolean).map(Number);
    const [step, totalSteps, percent] = values;
    if (step !== undefined && totalSteps !== undefined && percent !== undefined) {
      state.progression = { ...state.progression, step, totalSteps, percent };
    }
  }

  const region = text.match(/(关都|城都|丰缘|神奥|合众|卡洛斯)\s*·\s*第(\d+)章|\b(Kanto|Johto|Hoenn|Sinnoh|Unova|Kalos)\s*·\s*Chapter\s*(\d+)/i);
  if (region) {
    const regionName = region[1] ?? region[3];
    const chapter = Number(region[2] ?? region[4]);
    state.progression = {
      ...state.progression,
      ...(regionName ? { region: regionName } : {}),
      ...(Number.isFinite(chapter) ? { chapter } : {}),
    };
  }

  const levels = [...text.matchAll(/\bLv\.(\d+)/g)].map((match) => Number(match[1]));
  if (levels.length > 0) state.observedLevels = levels;

  const weather = text.match(/(?:⛈️\s*)?(雷暴|晴天|下雨|暴雨|Thunderstorm|Sunny|Rain)/i);
  const timeOfDay = text.match(/(?:☀️\s*)?(白天|夜晚|Day|Night)/i);
  if (weather?.[1] || timeOfDay?.[1]) {
    state.environment = {
      ...(weather?.[1] ? { weather: weather[1] } : {}),
      ...(timeOfDay?.[1] ? { timeOfDay: timeOfDay[1] } : {}),
    };
  }

  return state;
}

function findLocation(text: string): string | undefined {
  const knownLocation = text.match(/常青森林|常青市宝可梦中心|1号道路|Viridian Forest|Viridian City Pokémon Center|Route 1/i);
  return knownLocation?.[0];
}
