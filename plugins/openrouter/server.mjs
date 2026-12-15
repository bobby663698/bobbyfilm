// @ts-check
/**
 * OpenRouter, as the plugin host runs a service: its `service` export (bobbyfilm/server/service-programs.mjs), given a door
 * and never the key. BobbyFilm's cloud runs openrouter.mjs itself, with its own keys.
 */
export { default as service } from './openrouter.mjs';
