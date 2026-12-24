// Grounded read-only natural-language assistant.
// Queries ONLY actual verified database records via store.queryFacilities().
// Never fabricates facilities, prices, occupancy counts, or routing durations.

import { formatDistance, NAGPUR_REFERENCE } from './geo.js';
import { rankParkingOptions } from './recommendations.js';
import { isDemoAccessAllowed } from './security.js';

const MAX_QUERY_LENGTH = 240;

export function answerGroundedQuery(rawQuestion, store, { includeDemo = false } = {}) {
  if (typeof rawQuestion !== 'string' || rawQuestion.trim().length === 0) {
    return {
      ok: false,
      code: 'INVALID_QUERY',
      message: 'Question must be a non-empty string',
    };
  }
  const question = rawQuestion.trim();
  if (question.length > MAX_QUERY_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_QUERY',
      message: `Question must be at most ${MAX_QUERY_LENGTH} characters`,
    };
  }

  const effectiveIncludeDemo = isDemoAccessAllowed() ? Boolean(includeDemo) : false;
  const { items } = store.queryFacilities({
    limit: 100,
    includeDemo: effectiveIncludeDemo,
    refPoint: NAGPUR_REFERENCE,
  });

  if (items.length === 0) {
    return {
      ok: true,
      answer: `There are currently 0 curator-verified public parking facilities in the database (dataMode: ${store.dataMode()}). No live occupancy, prices, or operator permissions can be reported until verified operator records are added.`,
      citations: [],
      forecastStatus: 'withheld',
      dataMode: store.dataMode(),
    };
  }

  const ranked = rankParkingOptions(items, { refPoint: NAGPUR_REFERENCE });
  const top = ranked.slice(0, 3);

  const lines = top.map((entry, idx) => {
    const f = entry.facility;
    const availText =
      f.availability.state === 'known' && f.availability.spacesFree !== null
        ? `${f.availability.spacesFree}/${f.availability.spacesTotal ?? '—'} spaces (${f.availability.source})`
        : `availability ${f.availability.state}`;
    const distText =
      entry.distanceMeters !== null ? `${formatDistance(entry.distanceMeters)} straight-line` : 'distance n/a';
    return `${idx + 1}. ${f.displayName} [${f.id}] — ${f.locality}, ${distText}, ${availText}.`;
  });

  return {
    ok: true,
    answer: `Grounded results from ${items.length} record(s) in the store (note: straight-line distances only, forecasts withheld without >=168h authorized history): ${lines.join(' ')}`,
    citations: top.map((entry) => ({
      id: entry.facilityId,
      displayName: entry.displayName,
      isDemo: entry.facility.isDemo,
      verificationState: entry.facility.verification.state,
      coordinates: [entry.facility.latitude, entry.facility.longitude],
      sourceName: entry.facility.source.name,
      disclaimer: entry.facility.disclaimer,
    })),
    forecastStatus: 'withheld',
    dataMode: store.dataMode(),
  };
}
