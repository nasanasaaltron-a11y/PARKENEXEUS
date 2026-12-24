// Explainable parking recommendation engine over verified public facilities only.
// Uses only observed distance, verified availability, verified pricing (if observed),
// and verified conditions. Never invents traffic, routing times, prices, or occupancy.

import { formatDistance, haversineMeters } from './geo.js';

export function rankParkingOptions(facilities, { refPoint = null, preferKnownAvailability = true } = {}) {
  if (!Array.isArray(facilities)) return [];

  const scored = facilities
    .filter((f) => f && f.isDemo === false && f.verification?.state === 'verified')
    .map((facility) => {
      const reasons = [];
      let score = 50;

      const distanceMeters =
        typeof facility.distanceMeters === 'number'
          ? facility.distanceMeters
          : refPoint
            ? haversineMeters(
                refPoint.latitude,
                refPoint.longitude,
                facility.latitude,
                facility.longitude,
              )
            : null;

      if (distanceMeters !== null) {
        const penalty = Math.min(40, distanceMeters / 250);
        score -= penalty;
        reasons.push(`${formatDistance(distanceMeters)} straight-line from reference (no routing estimate)`);
      }

      const avail = facility.availability ?? { state: 'unknown', spacesFree: null };
      if (avail.state === 'known' && Number.isInteger(avail.spacesFree)) {
        if (avail.spacesFree === 0) {
          score -= 35;
          reasons.push(`0 of ${avail.spacesTotal ?? '—'} verified spaces free (${avail.source})`);
        } else {
          if (preferKnownAvailability) score += 25;
          score += Math.min(15, avail.spacesFree / 5);
          reasons.push(
            `${avail.spacesFree} of ${avail.spacesTotal ?? '—'} verified spaces observed (${avail.source})`,
          );
        }
      } else if (avail.state === 'stale') {
        score -= 10;
        reasons.push('Occupancy observation expired (stale); live availability unknown');
      } else {
        reasons.push('Live occupancy unknown (no authorized real-time sensor feed)');
      }

      const hasVerifiedPrice =
        facility.pricing &&
        facility.pricing.verified === true &&
        Number.isFinite(facility.pricing.hourlyInr) &&
        facility.pricing.hourlyInr >= 0;

      if (hasVerifiedPrice) {
        score += facility.pricing.hourlyInr === 0 ? 5 : Math.max(0, 4 - facility.pricing.hourlyInr / 50);
        reasons.push(
          facility.pricing.hourlyInr === 0
            ? 'Verified free parking'
            : `Verified rate: ₹${facility.pricing.hourlyInr}/hr`,
        );
      } else {
        reasons.push('Pricing not verified; check on-site tariff');
      }

      if (facility.verification?.operatorAuthorization) {
        reasons.push(`Verified operator: ${facility.operator?.name ?? 'Authorized'}`);
      }
      if (Array.isArray(facility.conditions) && facility.conditions.length > 0) {
        reasons.push(`Conditions verified: ${facility.conditions[0]}`);
      }

      return {
        facilityId: facility.id,
        displayName: facility.displayName,
        distanceMeters,
        score: Number(score.toFixed(2)),
        observed: {
          availabilityState: avail.state,
          spacesFree: avail.state === 'known' ? avail.spacesFree : null,
          spacesTotal: avail.spacesTotal ?? null,
          observedAt: avail.observedAt ?? null,
          hourlyInr: hasVerifiedPrice ? facility.pricing.hourlyInr : null,
        },
        forecast: null,
        reasons,
        facility,
      };
    });

  return scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(a.facilityId).localeCompare(String(b.facilityId));
  });
}
