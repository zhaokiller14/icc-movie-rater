// Per-IP rate limits (counted per route, per minute).
//
// Attendees use their own mobile data, and Tunisian carriers put many phones
// behind one public IP (carrier-grade NAT), so a few hundred people at the venue
// can look like a handful of IPs to the server. A load test with 300 attendees on
// one IP and 200/min limits locked 100 people out at login and rejected 157 votes.
//
// The limits are therefore set for "the whole room behind one IP" and only stop
// floods and code guessing: codes are 6 chars from 36 symbols (2.2 billion
// combinations), so at 3000 guesses/min one IP needs ~12 hours on average to hit
// any one of 1000 attendee codes.
const MINUTE = 60_000;

/** Every route not listed below. */
export const DEFAULT_LIMIT = { ttl: MINUTE, limit: 10_000 };

/** Routes that reveal whether a code exists: is-valid, is-admin, rated-movies. */
export const CODE_CHECK_LIMIT = { default: { ttl: MINUTE, limit: 3_000 } };

/** Votes. Duplicates are blocked by the database anyway. */
export const VOTE_LIMIT = { default: { ttl: MINUTE, limit: 3_000 } };
