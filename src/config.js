// Configured via local .env (EXPO_PUBLIC_SCRIPT_URL) or in-app Settings modal
export const DEFAULT_SCRIPT_URL = process.env.EXPO_PUBLIC_SCRIPT_URL || '';

export const STORAGE_KEYS = {
  SCRIPT_URL: '@boxpulse/script_url',
  LAST_PERSON: '@boxpulse/last_person',
  HAPTICS_ENABLED: '@boxpulse/haptics_enabled',
  OFFLINE_QUEUE: '@boxpulse/offline_queue',
  CACHED_STATE: '@boxpulse/cached_state',
};
