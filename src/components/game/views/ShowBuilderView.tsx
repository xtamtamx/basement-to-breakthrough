import React, { useState, useEffect, useRef } from 'react';
import { useGameStore } from '@stores/gameStore';
import { useUiHandoff } from '@stores/uiHandoffStore';
import { Venue, Show, Band, ShowDeal } from '@game/types';
import { haptics } from '@utils/mobile';
import { audio } from '@utils/simpleAudio';
import { synergyEngine } from '@game/mechanics/SynergyEngine';
import { computeLineupChemistry } from '@game/mechanics/lineupChemistry';
import { bandFactionBadge } from '@game/world/factionDisplay';
import { factionSystem } from '@game/mechanics/FactionSystem';
import { difficultySystem, gougeReputationMultiplier, FAIR_DOOR_PRICE } from '@game/mechanics/DifficultySystem';
import {
  bandBookingFee,
  bandDeposit,
  doorDealRefusal,
  doorDealRoomRefusal,
  doorSplitCost,
  BILL_POSITION_SHARE,
  DOOR_SPLIT_BAND_SHARE,
  DOOR_DEAL_DIY_POINTS,
} from '@game/mechanics/bandEconomy';
import { bandResponse, bandResponseMult } from '@game/mechanics/bandResponse';
import { computeTraitEffects, traitFeeMult, traitFires } from '@game/mechanics/bandTraitEffects';
import { BAND_TRAIT_CATALOG, CONDITION_LABEL, type CatalogEntry } from '@game/data/bandTraits';
import { isBandUnlocked } from '@game/world/bandUnlocks';
import { cityGenreFit, homeCityFit } from '@game/world/citySynergy';
import { projectBaseAttendance } from '@game/mechanics/attendanceProjection';
import { isVenueUnlocked } from '@game/world/venueProgression';
import { bookingCapacity, nextBookingSlotAt } from '@game/world/bookingCapacity';
import { resolveVenueCost } from '@game/mechanics/showCosts';
import { upgradeRevenueBonus } from '@game/mechanics/venueUpgradeEffects';
import { venueUpgradeSystem } from '@game/mechanics/VenueUpgradeSystem';
import { VenueUpgradeModal } from '@components/venue/VenueUpgradeModal';
import { VENUE_BLURBS } from '@game/data/venueTraits';
import { runManager } from '@game/mechanics/RunManager';
import { metaProgressionManager } from '@game/mechanics/MetaProgressionManager';
import { tutorialManager } from '@game/tutorial/TutorialManager';
import { COMBO_MULT_CAP } from '@game/constants/runConstants';
import { PixelIcon } from '@components/ui/PixelIcon';
import { BandLogo } from '@components/ui/BandLogo';

/** Step header with a numbered pill that lights up once its step is reachable. */
const StepHeader: React.FC<{
  step: number;
  title: string;
  active: boolean;
  trailing?: React.ReactNode;
}> = ({ step, title, active, trailing }) => (
  <h3 className="snes-pixel" style={{
    fontSize: '11px',
    /* Sits on the void wall between paper cards — needs the on-void token
       (ink is near-invisible on the dark wall in the paper skins). */
    color: active ? 'var(--skin-on-void, var(--snes-ink))' : 'var(--skin-on-void-dim, var(--snes-ink-mute))',
    margin: '0 0 8px',
    textTransform: 'uppercase',
    letterSpacing: 0,
    display: 'flex',
    alignItems: 'center',
    gap: '8px'
  }}>
    <span className="snes-pixel" style={{
      width: '22px',
      height: '22px',
      backgroundColor: active ? 'var(--snes-magenta)' : 'var(--snes-bg-2)',
      color: active ? 'var(--skin-on-accent, #f7efe0)' : 'var(--snes-ink-mute)',
      border: '2px solid var(--snes-void)',
      boxShadow: active
        ? 'inset 1px 1px 0 0 rgba(255,255,255,0.4)'
        : 'inset 1px 1px 0 0 var(--snes-line)',
      borderRadius: 0,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '11px',
      flexShrink: 0
    }}>{step}</span>
    {title}
    {trailing}
  </h3>
);

/** The catalogued (effect-carrying) traits of a band — flavor-only ids are skipped. */
const traitEntries = (band: Band): CatalogEntry[] =>
  (band.traits ?? []).map((t) => BAND_TRAIT_CATALOG[t.id]).filter(Boolean);

export const ShowBuilderView: React.FC = () => {
  const {
    allBands,
    rosterBandIds,
    venues: allVenues,
    peakReputation,
    money,
    districts,
    scheduledShows,
    scheduleShow,
    cities,
    currentCityId,
    factionStandings,
    eventCapacityPenalty,
    currentRound,
    diyPoints,
    reputation,
    hasSynergyDiscovered,
  } = useGameStore();
  const currentCity = cities.find((c) => c.id === currentCityId);
  // Only venues the scene has unlocked are bookable (scene-growth ladder).
  const venues = allVenues.filter((v) => isVenueUnlocked(v, peakReputation));

  const [selectedBandIds, setSelectedBandIds] = useState<string[]>([]);
  // Held by ID so the venue stays LIVE: buying an upgrade mid-booking changes the
  // room's capacity/atmosphere in the store, and a frozen copy would keep pricing
  // and projecting the crowd off the old room (preview != resolution).
  const [selectedVenueId, setSelectedVenueId] = useState<string | null>(null);
  const selectedVenue = selectedVenueId ? venues.find((v) => v.id === selectedVenueId) ?? null : null;
  const [ticketPrice, setTicketPrice] = useState(15);
  // How the bill gets paid. A guarantee is a flat fee and the whole gate is
  // yours; the door is no fee at all and the bill takes a share of what walks in.
  const [deal, setDeal] = useState<ShowDeal>('guarantee');
  const [leadTime, setLeadTime] = useState(3); // turns out to book — promo builds over the wait
  const [expandedCombo, setExpandedCombo] = useState<string | null>(null); // tap-to-reveal explainer
  // Venue whose upgrade/gear shop is open (the money sink, reachable from here).
  // Held by ID, never as an object: the shop's available-upgrade list and its
  // CAP/Owned readouts are computed FROM the venue passed in, so a frozen
  // snapshot would keep offering an upgrade you just bought (it re-purchased and
  // re-charged, since getAvailableUpgrades filters on venue.upgrades).
  const [upgradeVenueId, setUpgradeVenueId] = useState<string | null>(null);
  const upgradeVenue = upgradeVenueId ? allVenues.find((v) => v.id === upgradeVenueId) ?? null : null;
  // Transient "BOOKED" stamp + Upcoming-Shows row flash right after booking —
  // the most-repeated deliberate action used to end on a blank form.
  const [justBooked, setJustBooked] = useState<{ id: string; playsIn: number; combos: number } | null>(null);
  useEffect(() => {
    if (!justBooked) return;
    const t = setTimeout(() => setJustBooked(null), 1500);
    return () => clearTimeout(t);
  }, [justBooked]);

  const isSigned = (id: string) => rosterBandIds.includes(id);
  // You can book any UNLOCKED band: signed acts cost only your cut, unsigned acts
  // are bookable as guests for their full guarantee. Signed first, then cheapest.
  const bookableBands = allBands
    .filter((b) => isBandUnlocked(b.id))
    .sort((a, b) => (isSigned(b.id) ? 1 : 0) - (isSigned(a.id) ? 1 : 0) || a.popularity - b.popularity);
  const selectedBands = allBands.filter(b => selectedBandIds.includes(b.id));
  // Who on this bill will play for a percentage. An act big enough to want a
  // deposit wants the number in writing instead — unless it's signed to you, it's
  // a purist who'd play for gas money, or your name is good enough to bet on.
  // Rooms above the handshake ceiling book on contracts. That ceiling is what
  // holds the whole deal up: a door deal waives the booking deposit, so without
  // it the split is a way to book far above your weight for nothing up front.
  // See DOOR_DEAL_ROOM_CAP for the sim numbers behind the limit.
  const doorRefusals = [
    ...(selectedVenue ? [doorDealRoomRefusal(selectedVenue)] : []),
    ...selectedBands.map((b) => doorDealRefusal(b, { isSigned: isSigned(b.id), reputation })),
  ].filter((r): r is string => !!r);
  const canOfferDoor = doorRefusals.length === 0;
  // A guarantee is quoted FOR THE ROOM — an act's number is what its draw is worth
  // in the space you're offering — so the whole band list re-prices the moment you
  // pick a venue. Before you've picked one there's nothing to quote against, so the
  // list reads off the smallest room you can book and says "from".
  const cheapestRoom = [...venues].sort((a, b) => a.capacity - b.capacity)[0] ?? null;
  const feeRoom = selectedVenue ?? cheapestRoom;
  const feesAreIndicative = !selectedVenue;

  // Per-act fee the player actually pays: the room-quoted guarantee × difficulty,
  // cut for signed, then bent by how the band responds to your alignment +
  // reputation and by any unconditional fee trait (Works For Gas Money). Same
  // formula the resolver charges, factor for factor — the discount has to be
  // visible where you book.
  // Where this act sits on the bill, which is what it gets paid for. An act
  // already on the bill is priced at its slot; one you haven't picked yet is
  // priced at the slot it WOULD take, so the list shows what adding it costs.
  const billPositionOf = (b: Band) => {
    const i = selectedBands.findIndex((x) => x.id === b.id);
    return i >= 0 ? i : Math.min(selectedBands.length, BILL_POSITION_SHARE.length - 1);
  };
  const bandFee = (b: Band) =>
    feeRoom
      ? difficultySystem.getScaledBandCost(
          bandBookingFee(b.popularity, isSigned(b.id), feeRoom, billPositionOf(b)) *
            bandResponseMult(b, diyPoints, reputation) *
            traitFeeMult(b),
        )
      : 0;

  // Environmental rent context — the SAME multipliers the resolver charges
  // (difficulty × district × gentrification × run × meta × city signature),
  // shared by the venue cards and the Net preview so no surface shows base rent.
  const venueCostCtx = {
    districts,
    currentCityId,
    runVenueRentMult: runManager.getRunModifiers().venueRentMultiplier,
    metaVenueDiscountMult: metaProgressionManager.getRunStartBonuses().venueDiscountMultiplier,
  };

  const handleBandToggle = (bandId: string) => {
    if (difficultySystem.isBandUnavailable(bandId)) {
      haptics.error();
      return;
    }
    setSelectedBandIds(prev => {
      if (prev.includes(bandId)) {
        return prev.filter(id => id !== bandId);
      }
      // Max 3 bands per show
      if (prev.length < 3) {
        return [...prev, bandId];
      }
      return prev;
    });
    haptics.light();
  };

  // Cheapest upgrade still available at the selected room — the "from $X" teaser,
  // and the null check that hides the button on a fully-kitted venue.
  const cheapestUpgrade = (() => {
    if (!selectedVenue) return null;
    const costs = venueUpgradeSystem
      .getAvailableUpgrades(selectedVenue)
      .map((u) => u.cost)
      .filter((c) => typeof c === 'number');
    return costs.length ? Math.min(...costs) : null;
  })();

  const handleVenueSelect = (venue: Venue) => {
    if (difficultySystem.isVenueRaided(venue.id)) {
      haptics.error();
      return;
    }
    setSelectedVenueId(venue.id);
    haptics.light();
  };

  // Book from the map: the City venue sheet leaves its venue in the UI hand-off
  // store and switches here. Take it once and preselect it through the SAME gates
  // as tapping its card (a raided or unaffordable room stays unpicked, so the
  // hand-off can't book around them), then bring that room into view.
  const leftPaneRef = useRef<HTMLDivElement>(null);
  const venueStepRef = useRef<HTMLElement>(null);
  const pendingVenueId = useUiHandoff((s) => s.pendingVenueId);
  useEffect(() => {
    if (!pendingVenueId) return;
    const id = useUiHandoff.getState().takePendingVenueId();
    const venue = venues.find((v) => v.id === id);
    if (!venue) return;
    if (!difficultySystem.isVenueRaided(venue.id) && money >= venue.rent) setSelectedVenueId(venue.id);
    // Scroll the left pane itself (scrollIntoView would also nudge the
    // overflow-hidden shells around it). Step header at the top, unless that
    // would leave the room's own card below the fold.
    const pane = leftPaneRef.current;
    const step = venueStepRef.current;
    if (!pane || !step) return;
    const paneTop = pane.getBoundingClientRect().top;
    let top = pane.scrollTop + step.getBoundingClientRect().top - paneTop;
    const card = step.querySelector<HTMLElement>(`[data-venue-id="${venue.id}"]`);
    if (card) {
      const cardBottom = pane.scrollTop + card.getBoundingClientRect().bottom - paneTop;
      if (cardBottom - top > pane.clientHeight) top = cardBottom - pane.clientHeight + 8;
    }
    pane.scrollTop = Math.max(0, top);
  }, [pendingVenueId, venues, money]);

  const calculateShowPreview = () => {
    if (!selectedVenue || selectedBands.length === 0) return null;

    // Band+venue combo synergies — but only surface the ones the promoter has
    // already DISCOVERED. An undiscovered synergy stays hidden until it fires and
    // is revealed when the show resolves (TurnResolutionEngine discovers it after
    // the fact), so listing/counting it here would spoil the reveal. The honest
    // crowd + cash still bake in EVERY synergy (projectBaseAttendance computes its
    // own full multiplier below), so the money never lies — we only hide the names,
    // count and ×N readout of combos the player hasn't learned yet.
    const synergies = synergyEngine
      .calculateSynergies(selectedBands, selectedVenue)
      .filter((s) => !!s.id && hasSynergyDiscovered(s.id));
    const totalMultiplier = Math.min(synergyEngine.getTotalMultiplier(synergies), COMBO_MULT_CAP);
    const reputationBonus = synergyEngine.getTotalReputationBonus(synergies);

    // City scene fit: the local scene turns out for its own sound (headliner).
    const sceneFit = cityGenreFit(currentCity?.primaryGenre, selectedBands[0].genre);
    // Hometown crowd: the headliner playing its OWN home city (band-specific, stacks).
    const homeFit = homeCityFit(selectedBands[0].homeCity, currentCityId);

    // Bill chemistry — how the bands get along (faction affinity + co-billing
    // drift). Pure, so this preview matches what executeShow applies. (Kept for the
    // chemistry display; the attendance number itself comes from the shared helper.)
    const lineupChem = computeLineupChemistry(selectedBands);
    // Faction show-modifier (your standing with the headliner's faction). Computed
    // PURELY from store standings via the same getShowModifiersFrom + clamps the
    // engine uses, so the previewed crowd/payoff matches resolution (identity at
    // neutral standings → no early-game effect).
    const fMods = factionSystem.getShowModifiersFrom(selectedBands[0], factionStandings);
    const factionAttMult = Math.max(0.92, Math.min(1.08, 1 + (fMods.fanBonus - 1) * 0.4));
    const factionMoneyMult = 1 + Math.max(-0.05, Math.min(0.05, fMods.moneyModifier));
    const factionAttPct = Math.round((factionAttMult - 1) * 100);
    // A live crisis (e.g. police_crackdown) shrinks every room's effective capacity
    // THIS turn — mirror the engine's floored reduction so the preview doesn't
    // oversell a room the cops just capped.
    const effectiveCapacity = Math.max(1, selectedVenue.capacity - (eventCapacityPenalty ?? 0));
    // Projected (pre-promo) crowd via the SHARED helper, so this preview and the
    // Promote screen's expected attendance can never disagree (projectBaseAttendance).
    const finalAttendance = projectBaseAttendance({
      bands: selectedBands,
      venue: selectedVenue,
      cityPrimaryGenre: currentCity?.primaryGenre,
      currentCityId,
      factionStandings,
      eventCapacityPenalty,
      ticketPrice, // fold in the resolver's price-resistance penalty so the slider preview can't lie
      deal, // a band playing for the door works its own night — same bump the resolver applies
    });

    // Band traits that FIRE for THIS room + THIS bill (the shared helper the
    // resolver uses). The crowd already carries traitFx.attendanceMult — it comes
    // baked into projectBaseAttendance — so nothing below re-applies it; the
    // money/fan/rep multipliers are separate resolver terms and are folded in
    // where the resolver folds them in, or the preview would under-quote.
    const traitFx = computeTraitEffects(selectedBands, selectedVenue, selectedBands.length);

    // Revenue includes bar sales where the venue has a bar, the venue's summed
    // upgrade revenue bonus (VIP Area / Install Bar — the same shared helper
    // the resolver applies), the faction money modifier and trait money traits.
    const upgradeRevenueMult = 1 + upgradeRevenueBonus(selectedVenue) / 100;
    const grossRevenue = Math.floor((finalAttendance * ticketPrice + (selectedVenue.hasBar ? finalAttendance * 5 : 0)) * factionMoneyMult * upgradeRevenueMult * traitFx.moneyMult);
    // Costs: the real venue rent (SAME formula the resolver charges, via the
    // shared venueCostCtx) PLUS the per-band fee for every act. The preview used
    // to apply only difficulty scaling, so a priced room could resolve at ~1.8×
    // and a "break-even" bill quietly lost money — the most misleading number in
    // the game.
    const venueCost = resolveVenueCost(selectedVenue, venueCostCtx);
    // On a door deal there are no fees to add up — what the bill costs you is a
    // share of the gate, which is why this number moves when the crowd does.
    const bandCost =
      deal === 'door'
        ? doorSplitCost(finalAttendance, ticketPrice)
        : selectedBands.reduce((sum, b) => sum + bandFee(b), 0);
    const netRevenue = grossRevenue - venueCost - bandCost;

    // Fans + reputation are the stats the RUN is won with, and both come straight
    // off the crowd (resolver: fans = ⌊att/5⌋, rep = ⌊att/11⌋ before its instinct /
    // combo / faction multipliers and the rep soft-cap). Showing only money made a
    // pricier, emptier room look strictly better — it pays more cash while starving
    // the win bar. Shown in the same forward-looking register as EXPECTED CROWD
    // (pre-promo, pre-hype), so bonuses can only move it up at resolution.
    const expectedFans = Math.floor(Math.floor(finalAttendance / 5) * traitFx.fanMult);
    // Gouging the door costs cred — the SAME pure price function the resolver
    // applies, so the number here is the number that lands.
    const gougeRepMult = gougeReputationMultiplier(ticketPrice);
    const expectedRep = Math.floor(Math.floor(finalAttendance / 11) * gougeRepMult * traitFx.repMult);
    const isGouging = gougeRepMult < 1;

    return {
      synergies,
      totalMultiplier,
      reputationBonus,
      sceneFit,
      homeFit,
      lineupChem,
      factionAttPct,
      expectedAttendance: finalAttendance,
      grossRevenue,
      venueCost,
      bandCost,
      netRevenue,
      expectedFans,
      expectedRep,
      isGouging,
      traitsFiring: traitFx.firing,
      dealIsDoor: deal === 'door',
      traitStress: traitFx.stressDelta,
      capacity: effectiveCapacity
    };
  };

  // Adding an act who won't take a percentage withdraws the offer rather than
  // quietly booking a deal they never agreed to.
  useEffect(() => {
    if (deal === 'door' && !canOfferDoor) setDeal('guarantee');
  }, [deal, canOfferDoor]);

  const preview = calculateShowPreview();
  // Net written the way the breakdown writes it (+$22 / -$45), shared by the
  // rail's Net row and the pinned Book button so the decision number is on the CTA.
  const netLabel = preview ? `${preview.netRevenue >= 0 ? '+' : '-'}$${Math.abs(preview.netRevenue)}` : '';

  // The "ooh!" beat: when tweaking the bill lights up a NEW combo, ding +
  // buzz so build-craft feels alive. Only fires on an increase (not on un-picks
  // or ticket-price tweaks), tracked across renders by a ref.
  const synergyCount = preview?.synergies.length ?? 0;
  const prevSynergyCount = useRef(0);
  useEffect(() => {
    if (synergyCount > prevSynergyCount.current) {
      audio.synergy();
      haptics.medium();
    }
    prevSynergyCount.current = synergyCount;
  }, [synergyCount]);

  // Booking-capacity ramp: only so many shows can sit in the promo pipeline at
  // once. Counts shows still AWAITING their date — one playing this turn has
  // finished promoting and no longer holds a slot. Grows with peak reputation.
  const bookingSlots = bookingCapacity(peakReputation);
  const showsInPipeline = scheduledShows.filter(
    (s) => s.status === 'SCHEDULED' && (s.scheduledTurn ?? currentRound) > currentRound,
  ).length;
  const atBookingCap = showsInPipeline >= bookingSlots;
  const nextSlotRep = nextBookingSlotAt(peakReputation);

  // Up-front outlay actually held at booking (matches gameStore.scheduleShow):
  // venue rent + a slice of any BIG act's fee. Small local acts book on a
  // handshake; the rest of every band's fee comes out of SHOW DAY (paid from the
  // door). So you book on the deposit — but can't book a legend you can't at
  // least half-afford. The right-rail Net still shows the true payoff so a losing
  // bill is a visible, informed risk (the economy is allowed to bite).
  const venueRentDeposit = selectedVenue ? Math.max(0, selectedVenue.rent) : 0;
  // A percentage has nothing to hold half of, so a door deal is rent-only up
  // front — the whole reason a broke promoter offers one.
  const bandDepositTotal =
    deal === 'door'
      ? 0
      : selectedBands.reduce(
          (sum, b, billPosition) =>
            sum + (selectedVenue ? bandDeposit(b.popularity, isSigned(b.id), selectedVenue, billPosition) : 0),
          0,
        );
  const upFrontDue = venueRentDeposit + bandDepositTotal;

  // Gate on the up-front deposit + booking capacity (can't over-book past slots).
  const canBook =
    selectedBands.length > 0 &&
    !!selectedVenue &&
    !!preview &&
    !atBookingCap &&
    money >= upFrontDue;

  const handleBookShow = () => {
    if (!canBook) return;

    // Create show object. Timestamp + random suffix so two shows booked in the same
    // millisecond can't collide — the id is the key in the promotion Map, the
    // completeShow filter, and the snapshot dedup, all of which assume uniqueness.
    const show: Show = {
      id: `show-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      venueId: selectedVenue!.id,
      bandId: selectedBands[0].id,
      lineup: selectedBands.map(b => b.id),
      ticketPrice,
      // Authoritative at the moment of booking rather than trusting the effect
      // that withdraws the offer: an act who refuses a percentage can never end
      // up on a percentage, whatever order the state settled in.
      deal: canOfferDoor ? deal : 'guarantee',
      date: new Date(),
      status: "SCHEDULED",
      revenue: 0,
    };

    // During the guided tutorial, book the very first show only 1 turn out so the
    // single coached "Next Turn" actually resolves it and the player sees their
    // damage report (the default 3-turn promotion would leave that step empty).
    const duringTutorialBuild =
      tutorialManager.isActive() &&
      tutorialManager.getCurrentStep()?.id === 'build-show';
    const playsIn = duringTutorialBuild ? 1 : leadTime;
    scheduleShow(show, playsIn);
    haptics.success();
    audio.play('cardDrop'); // satisfying "thunk" as the show lands on the calendar
    // Visual payoff: a transient BOOKED stamp by the button + a brief flash on
    // the new Upcoming Shows row. No extra fanfare here — the synergy ding
    // already fired when the combo lit up, and soldOut() stays reserved for an
    // actual sold-out night (the results-modal escalation ladder).
    setJustBooked({ id: show.id, playsIn, combos: preview?.synergies.length ?? 0 });

    // Reset selections
    setSelectedBandIds([]);
    setSelectedVenueId(null);
    setTicketPrice(15);
    setDeal('guarantee');
    // Back to the top, where the new Upcoming Shows row is flashing — the reset
    // form used to sit under a deep scroll with nothing to look at.
    leftPaneRef.current?.scrollTo({ top: 0 });
  };

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      height: '100%',
      backgroundColor: 'var(--snes-void)',
      overflow: 'hidden'
    }}>
      {/* Header */}
      <div className="snes-bar snes-bar--top" style={{
        padding: '6px 12px',
        flexShrink: 0,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '10px'
      }}>
        <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: '12px' }}>
          <h2 className="snes-pixel" style={{
            fontSize: '12px',
            color: 'var(--snes-magenta)',
            margin: 0,
            letterSpacing: 0,
          }}>Book a Show</h2>
          <span style={{
            fontSize: '11px',
            color: 'var(--snes-ink-dim)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}>Lineup, venue, price — make it a night.</span>
        </div>
      </div>

      {/* Content — landscape two-pane: build inputs scroll on the LEFT; the live
          payoff + Book stay pinned on the RIGHT, always in view while you pick. */}
      <div style={{ flex: 1, display: 'flex', gap: '12px', minHeight: 0, padding: '12px', paddingBottom: 'calc(var(--nav-h, 42px) + 8px + env(safe-area-inset-bottom))' }}>
        <div ref={leftPaneRef} style={{ flex: '1.5 1 0', overflowY: 'auto', minWidth: 0, paddingRight: '2px' }}>
        {/* Upcoming shows — what's booked and when it plays (reactive countdown). */}
        {scheduledShows.filter((s) => s.status === 'SCHEDULED').length > 0 && (
          <div className="snes-panel-inset" style={{ marginBottom: '16px', padding: '10px 12px' }}>
            <div className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-gold)', letterSpacing: 0, marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <PixelIcon name="calendar" size={12} /> Upcoming Shows
            </div>
            {scheduledShows.filter((s) => s.status === 'SCHEDULED').map((s) => {
              const inTurns = (s.scheduledTurn ?? currentRound) - currentRound;
              const headliner = allBands.find((b) => b.id === (s.lineup?.[0] ?? s.bandId));
              // The rest of the bill, so a three-band night doesn't read as a solo set.
              const moreActs = Math.max(0, (s.lineup?.length ?? 1) - 1);
              const venue = allVenues.find((v) => v.id === s.venueId);
              const isFresh = justBooked?.id === s.id; // just landed — flash it gold
              return (
                <div key={s.id} className={isFresh ? 'btb-glow' : undefined} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', padding: '3px 0' }}>
                  <span style={{ flex: 1, fontSize: '11px', color: isFresh ? 'var(--snes-gold)' : 'var(--snes-ink-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                    {headliner ? <BandLogo band={headliner} variant="inline" /> : '???'}
                    {moreActs > 0 && ` + ${moreActs} more`} · {venue?.name ?? '???'}
                  </span>
                  <span className="snes-pixel" style={{ flexShrink: 0, fontSize: '11px', letterSpacing: 0, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    {/* The terms you agreed to, still readable on show week — a
                        door deal changes what the night is worth, so it can't
                        vanish the moment the form resets. */}
                    {s.deal === 'door' && (
                      <span style={{ color: 'var(--snes-cyan)' }}>{Math.round(DOOR_SPLIT_BAND_SHARE * 100)}% door</span>
                    )}
                    <span style={{ color: inTurns <= 1 ? 'var(--snes-red)' : 'var(--snes-green)' }}>
                      {inTurns <= 0 ? 'tonight' : inTurns === 1 ? 'next turn' : `in ${inTurns} turns`}
                    </span>
                  </span>
                  {/* Where it is — switches to City and frames the room. */}
                  <button
                    type="button"
                    className="snes-btn snes-btn--ghost"
                    onClick={() => { haptics.light(); useUiHandoff.getState().showOnMap('venue', s.venueId); }}
                    aria-label={`Show on map: ${venue?.name ?? 'this venue'}`}
                    style={{ flexShrink: 0, minHeight: '36px', padding: '0 10px', gap: '5px' }}
                  >
                    <PixelIcon name="pin" size={11} /> Map
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Step 1: Select Bands */}
        <section style={{ marginBottom: '16px' }}>
          <StepHeader
            step={1}
            title="Pick the Lineup"
            active
            trailing={<span className="snes-pixel" style={{
              marginLeft: 'auto',
              fontSize: '11px',
              /* Lives inside the on-void StepHeader — ink-family tokens wash out
                 on the wall; use the on-void pair like the title does. */
              color: selectedBandIds.length > 0 ? 'var(--skin-on-void, var(--snes-ink))' : 'var(--skin-on-void-dim, var(--snes-ink-mute))',
              letterSpacing: 0
            }}>{selectedBandIds.length}/3</span>}
          />

          {bookableBands.length === 0 ? (
            <div className="snes-panel-inset" style={{
              padding: '24px',
              textAlign: 'center',
              color: 'var(--snes-ink-dim)'
            }}>
              <PixelIcon name="fans" size={28} color="var(--snes-ink-mute)" style={{ marginBottom: '8px' }} />
              <p className="snes-pixel" style={{ margin: '0 0 8px', fontSize: '11px', color: 'var(--snes-ink)' }}>No bands available</p>
              <p style={{ fontSize: '12px', margin: 0, color: 'var(--snes-ink-dim)' }}>Unlock acts by playing — then sign them or book them as guests.</p>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: '6px' }}>
              {bookableBands.map(band => {
                const isSelected = selectedBandIds.includes(band.id);
                const isUnavailable = difficultySystem.isBandUnavailable(band.id);
                const isBlocked = isUnavailable || (!isSelected && selectedBandIds.length >= 3);
                // How this act reads YOU (alignment + rep) — shown as the result.
                const resp = bandResponse(band, diyPoints, reputation);
                // What this act BRINGS, and whether the bill you're building would
                // actually trigger it. An unpicked act is judged against the bill it
                // would make (size + 1), so the chip answers "if I add them" — the
                // same room + bill the resolver will see.
                const entries = traitEntries(band);
                const prospectiveBill = isSelected ? selectedBandIds.length : selectedBandIds.length + 1;
                return (
                  <button
                    key={band.id}
                    onClick={() => handleBandToggle(band.id)}
                    disabled={isBlocked}
                    aria-pressed={isSelected}
                    className="snes-panel"
                    style={{
                      /* The skin's .snes-panel is the card; only the state edge is ours. */
                      borderColor: isUnavailable ? 'var(--snes-red)' : isSelected ? 'var(--snes-magenta)' : undefined,
                      padding: '10px 12px',
                      minHeight: '44px',
                      cursor: isBlocked ? 'not-allowed' : 'pointer',
                      opacity: isBlocked ? 0.55 : 1,
                      transition: 'none',
                      textAlign: 'left'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div style={{ minWidth: 0 }}>
                        <div className="snes-pixel" style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '10px',
                          color: 'var(--snes-ink)',
                          marginBottom: '6px',
                          letterSpacing: 0
                        }}>
                          {/* Faction allegiance dot — scene politics at a glance */}
                          {(() => {
                            const fb = bandFactionBadge(band);
                            return fb ? <span title={fb.name} style={{ width: '8px', height: '8px', borderRadius: '50%', background: fb.color, flexShrink: 0 }} /> : null;
                          })()}
                          <BandLogo band={band} variant="row" style={{ minWidth: 0 }} />
                        </div>
                        <div style={{
                          fontSize: '11px',
                          /* Ink, not magenta, when picked — magenta and red are one
                             hue in the paper skin; the border carries the selection. */
                          color: isUnavailable ? 'var(--snes-red)' : isSelected ? 'var(--snes-ink)' : 'var(--snes-ink-dim)'
                        }}>
                          {isUnavailable
                            ? 'On a drama break this turn'
                            : `${band.genre} • Pop ${band.popularity}`}
                        </div>
                        {!isUnavailable && (
                          <div className="snes-pixel" style={{ fontSize: '11px', marginTop: '5px', letterSpacing: 0, display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', color: isSigned(band.id) ? 'var(--snes-green)' : 'var(--snes-gold)' }}>
                            {deal === 'door' ? (
                              /* On a door deal nobody quotes a fee — the only thing
                                 worth saying about an act is whether it will take
                                 the deal at all. */
                              (() => {
                                const refusal = doorDealRefusal(band, { isSigned: isSigned(band.id), reputation });
                                return refusal ? (
                                  <span style={{ color: 'var(--snes-red)' }}>WANTS A GUARANTEE</span>
                                ) : (
                                  <span>PLAYS FOR THE DOOR</span>
                                );
                              })()
                            ) : isSigned(band.id) ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                <PixelIcon name="fame" size={12} /> SIGNED · {feesAreIndicative ? 'from ' : ''}${bandFee(band)} (your cut)
                              </span>
                            ) : (
                              <span>GUEST · {feesAreIndicative ? 'from ' : ''}${bandFee(band)} guarantee</span>
                            )}
                            {deal !== 'door' && selectedVenue && bandDeposit(band.popularity, isSigned(band.id), selectedVenue, billPositionOf(band)) > 0 && (
                              <span style={{ color: 'var(--snes-purple)' }}>· ${bandDeposit(band.popularity, isSigned(band.id), selectedVenue, billPositionOf(band))} held at booking</span>
                            )}
                          </div>
                        )}
                        {/* What the act brings, and when. Lights green the moment the
                            selected room + bill would actually fire it. */}
                        {!isUnavailable && entries.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '5px' }}>
                            {entries.map((e) => {
                              const fires = !!selectedVenue && traitFires(e.effect.when, selectedVenue, prospectiveBill);
                              return (
                                <span
                                  key={e.trait.id}
                                  title={`${CONDITION_LABEL[e.effect.when]} — ${e.blurb}`}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '2px 5px',
                                    backgroundColor: 'var(--snes-bg)',
                                    border: `1px solid ${fires ? 'var(--snes-green)' : 'var(--snes-line)'}`,
                                    minWidth: 0
                                  }}
                                >
                                  <span className="snes-pixel" style={{ fontSize: '11px', letterSpacing: 0, color: fires ? 'var(--snes-green)' : 'var(--snes-cyan)' }}>
                                    {e.trait.name}
                                  </span>
                                  <span style={{ fontSize: '11px', color: fires ? 'var(--snes-green)' : 'var(--snes-ink-mute)' }}>
                                    {CONDITION_LABEL[e.effect.when]}
                                  </span>
                                </span>
                              );
                            })}
                          </div>
                        )}
                        {!isUnavailable && resp.note && (
                          <div className="snes-pixel" style={{ fontSize: '11px', marginTop: '3px', letterSpacing: 0, color: resp.tone === 'good' ? 'var(--snes-green)' : resp.tone === 'bad' ? 'var(--snes-red)' : 'var(--snes-ink-dim)' }}>
                            {resp.note}
                          </div>
                        )}
                      </div>
                      <span style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
                        {isUnavailable ? (
                          <PixelIcon name="ban" size={16} color="var(--snes-red)" />
                        ) : isSelected ? (
                          <span style={{
                            width: '22px',
                            height: '22px',
                            borderRadius: 0,
                            backgroundColor: 'var(--snes-magenta)',
                            border: '2px solid var(--snes-void)',
                            boxShadow: 'inset 1px 1px 0 0 rgba(255,255,255,0.4)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}>
                            <PixelIcon name="check" size={14} color="var(--skin-on-accent, #f7efe0)" />
                          </span>
                        ) : (
                          <span style={{
                            width: '22px',
                            height: '22px',
                            borderRadius: 0,
                            backgroundColor: 'var(--snes-bg-2)',
                            border: '2px solid var(--snes-line)'
                          }} />
                        )}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Step 2: Select Venue */}
        <section ref={venueStepRef} style={{ marginBottom: '16px' }}>
          <StepHeader step={2} title="Choose a Venue" active={selectedBandIds.length > 0} />

          <div style={{ display: 'grid', gap: '8px' }}>
            {venues.map(venue => {
              const isSelected = selectedVenue?.id === venue.id;
              const isRaided = difficultySystem.isVenueRaided(venue.id);
              // What a night HERE actually costs — the resolver's full formula,
              // so comparing rooms uses real prices and gentrification's rent
              // creep is visible turn over turn (base rent never moves).
              const effectiveRent = resolveVenueCost(venue, venueCostCtx);
              // The affordability gate stays on BASE rent: that's the deposit
              // actually held at booking (gameStore.scheduleShow) — the rest is
              // settled show-day from the door, and a losing night is an
              // allowed, informed risk.
              const canAfford = money >= venue.rent;
              const isBlocked = !canAfford || isRaided;

              return (
                <button
                  key={venue.id}
                  data-venue-id={venue.id}
                  onClick={() => handleVenueSelect(venue)}
                  disabled={isBlocked}
                  aria-pressed={isSelected}
                  className="snes-panel"
                  style={{
                    borderColor: isRaided ? 'var(--snes-red)' : isSelected ? 'var(--snes-magenta)' : undefined,
                    padding: '12px',
                    cursor: isBlocked ? 'not-allowed' : 'pointer',
                    opacity: isBlocked ? 0.55 : 1,
                    transition: 'none',
                    textAlign: 'left'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="snes-pixel" style={{
                        fontSize: '12px',
                        color: 'var(--snes-ink)',
                        marginBottom: '6px',
                        letterSpacing: 0
                      }}>{venue.name}</div>
                      <div style={{
                        fontSize: '12px',
                        color: isSelected ? 'var(--snes-ink)' : 'var(--snes-ink-dim)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px'
                      }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                          <PixelIcon name="pin" size={12} color="var(--snes-cyan)" /> {venue.location.name}
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                          <PixelIcon name="fans" size={12} color="var(--snes-purple)" /> {venue.capacity}
                        </span>
                      </div>
                      {/* One line of room character — the ladder finally speaks. */}
                      {VENUE_BLURBS[venue.id] && (
                        <div style={{
                          fontSize: '11px',
                          color: 'var(--snes-ink-dim)',
                          fontStyle: 'italic',
                          marginTop: '6px',
                          lineHeight: 1.5
                        }}>
                          {VENUE_BLURBS[venue.id]}
                        </div>
                      )}
                      {/* Character chips (flavor, not stats — tap-and-hold/hover
                          for the story). Old saves may carry trait-less venues. */}
                      {(venue.traits?.length ?? 0) > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '6px' }}>
                          {venue.traits.map((t) => (
                            <span
                              key={t.id}
                              className="snes-pixel"
                              title={t.description}
                              style={{
                                fontSize: '11px',
                                letterSpacing: 0,
                                color: 'var(--snes-cyan)',
                                backgroundColor: 'var(--snes-bg)',
                                border: '1px solid var(--snes-line)',
                                padding: '2px 5px'
                              }}
                            >
                              {t.name}
                            </span>
                          ))}
                        </div>
                      )}
                      {isRaided && (
                        <div style={{
                          fontSize: '11px',
                          color: 'var(--snes-red)',
                          marginTop: '6px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px'
                        }}>
                          <PixelIcon name="ban" size={12} /> Police shutdown — closed this turn
                        </div>
                      )}
                    </div>
                    <span className="snes-pixel" style={{
                      flexShrink: 0,
                      fontSize: '11px',
                      color: canAfford ? 'var(--snes-green)' : 'var(--snes-red)'
                    }}>
                      ${effectiveRent}
                    </span>
                  </div>
                  {!canAfford && (
                    <div style={{
                      marginTop: '8px',
                      fontSize: '11px',
                      color: 'var(--snes-red)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px'
                    }}>
                      <PixelIcon name="caution" size={12} />
                      Can't front the ${venue.rent} rent deposit
                    </div>
                  )}
                </button>
              );
            })}
          </div>
          {/* THE MONEY SINK, AT THE POINT OF DECISION. Every venue upgrade and
              piece of gear (15 upgrades, $150-$5,000, per venue) already existed
              — but only reachable by tapping a building on the City map, so a
              late-run promoter sitting on five figures had no idea there was
              anything to buy. Surfaced here, where you are already comparing
              rooms by capacity and rent. Rendered OUTSIDE the venue cards
              because each card is itself a <button>. */}
          {selectedVenue && cheapestUpgrade !== null && (
            <button
              onClick={() => { haptics.light(); setUpgradeVenueId(selectedVenue.id); }}
              className="snes-btn"
              style={{
                width: '100%', marginTop: '10px', minHeight: '44px',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                cursor: 'pointer', fontSize: '12px',
              }}
            >
              <PixelIcon name="gear" size={13} />
              Improve {selectedVenue.name}
              <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-green)' }}>
                from ${cheapestUpgrade}
              </span>
            </button>
          )}
        </section>

        {/* Step 3: the money — what you charge at the door, and how the bill gets paid */}
        <section style={{ marginBottom: '16px' }}>
          <StepHeader step={3} title="Settle The Terms" active={!!selectedVenue} />

          <div className="snes-panel" style={{
            padding: '16px'
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              marginBottom: '12px'
            }}>
              <span className="snes-pixel" style={{
                color: 'var(--snes-ink-dim)',
                fontSize: '11px',
                textTransform: 'uppercase',
                letterSpacing: 0
              }}>Door Price</span>
              <span className="snes-pixel" style={{ fontSize: '14px', color: 'var(--snes-green)' }}>${ticketPrice}</span>
            </div>
            <input
              type="range"
              className="snes-slider"
              min="5"
              max="50"
              step="5"
              value={ticketPrice}
              onChange={(e) => { setTicketPrice(Number(e.target.value)); haptics.light(); }}
              style={{
                width: '100%',
                outline: 'none',
                /* Dynamic fill painted on the .snes-slider track pseudo-elements
                   (the element box is the 44px hit strip, not the visual track). */
                '--snes-slider-fill': `linear-gradient(to right, var(--snes-magenta) 0%, var(--snes-magenta) ${(ticketPrice - 5) / 45 * 100}%, var(--snes-bg-3) ${(ticketPrice - 5) / 45 * 100}%, var(--snes-bg-3) 100%)`
              } as React.CSSProperties}
            />
            {/* Live tradeoff readout — the price↔attendance relationship is the
                key micro-decision; surface it right at the slider, not buried in
                the preview below. */}
            {preview && (
              <div className="snes-pixel" style={{ marginTop: '8px', fontSize: '11px', color: 'var(--snes-ink-dim)', textAlign: 'center', letterSpacing: 0 }}>
                <span style={{ color: 'var(--snes-purple)' }}>≈{preview.expectedAttendance}</span> in
                <span style={{ color: 'var(--snes-ink-mute)' }}> · </span>
                <span style={{ color: 'var(--snes-green)' }}>${preview.grossRevenue}</span> door
              </div>
            )}
            <div className="snes-pixel" style={{
              display: 'flex',
              justifyContent: 'space-between',
              marginTop: '8px',
              fontSize: '11px',
              color: 'var(--snes-ink-mute)'
            }}>
              <span>$5</span>
              <span>$50</span>
            </div>

            {/* The oldest argument in booking: a flat fee, or a cut of the door.
                Sits under the price because the two numbers are one decision —
                what the bill takes on a door deal moves every time you drag the
                slider. */}
            <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '2px solid var(--snes-line)' }}>
              <div className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', textTransform: 'uppercase', letterSpacing: 0, marginBottom: '8px' }}>
                How The Bill Gets Paid
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                {([
                  { id: 'guarantee' as const, label: 'Guarantee', sub: preview ? `-$${selectedBands.reduce((s, b) => s + bandFee(b), 0)}` : 'flat fee' },
                  { id: 'door' as const, label: 'Door Split', sub: `${Math.round(DOOR_SPLIT_BAND_SHARE * 100)}%` },
                ]).map((opt) => {
                  const active = deal === opt.id;
                  const locked = opt.id === 'door' && !canOfferDoor;
                  return (
                    <button
                      key={opt.id}
                      onClick={() => { if (locked) { haptics.error(); return; } setDeal(opt.id); haptics.light(); }}
                      disabled={locked}
                      aria-pressed={active}
                      className="snes-pixel btb-press"
                      style={{
                        flex: 1, minHeight: '44px', fontSize: '11px', letterSpacing: 0,
                        cursor: locked ? 'not-allowed' : 'pointer',
                        opacity: locked ? 0.45 : 1,
                        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '3px',
                        background: active ? 'var(--snes-magenta)' : 'var(--snes-bg-3)',
                        color: active ? 'var(--skin-on-accent, #f7efe0)' : 'var(--snes-ink-dim)',
                        border: active ? '2px solid var(--snes-void)' : '2px solid var(--snes-line)',
                        boxShadow: 'inset 1px 1px 0 0 var(--snes-edge-lt)', borderRadius: 0,
                      }}
                    >
                      <span>{opt.label}</span>
                      <span style={{ fontSize: '11px', opacity: 0.85 }}>{opt.sub}</span>
                    </button>
                  );
                })}
              </div>
              <p style={{ fontSize: '10px', color: canOfferDoor ? 'var(--snes-ink-mute)' : 'var(--snes-red)', margin: '8px 0 0', lineHeight: 1.4 }}>
                {!canOfferDoor
                  ? `${doorRefusals[0]} — no percentage, no show.`
                  : deal === 'door'
                    ? 'No fee, no deposit — the bill takes 60% of the door, you keep the bar, and the scene notices who carried the risk. The cheaper your door, the better this deal gets.'
                    : 'Flat fees, quoted for this room and paid show day. Every dollar at the door is yours — and you owe the fees whether four people come or four hundred.'}
              </p>
            </div>
          </div>
        </section>

        {/* Show Preview */}
        {preview && (
          <section data-tut="combos" style={{ marginBottom: '16px' }}>
            <h3 className="snes-pixel" style={{
              fontSize: '11px',
              /* Sits on the void wall (outside the panel below) — ink is
                 near-invisible there in the paper skins; use the on-void token. */
              color: 'var(--skin-on-void, var(--snes-ink))',
              margin: '0 0 8px',
              textTransform: 'uppercase',
              letterSpacing: 0,
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}>
              <PixelIcon name="sparkle" size={14} color="var(--snes-green)" />
              The Night Ahead
            </h3>

            <div className="snes-panel" style={{
              padding: '16px'
            }}>
              {/* City scene fit — the local crowd loves its own sound */}
              {preview.sceneFit.tier !== 'neutral' && (
                <div className="snes-panel-inset" style={{
                  border: `2px solid ${preview.sceneFit.tier === 'perfect' ? 'var(--snes-gold)' : 'var(--snes-cyan)'}`,
                  padding: '8px 10px',
                  marginBottom: '16px',
                }}>
                  <span className="snes-pixel" style={{ fontSize: '11px', color: preview.sceneFit.tier === 'perfect' ? 'var(--snes-gold)' : 'var(--snes-cyan)', letterSpacing: 0, display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <PixelIcon name="fire" size={12} /> {preview.sceneFit.label} in {currentCity?.name} (+{Math.round((preview.sceneFit.multiplier - 1) * 100)}% crowd)
                  </span>
                </div>
              )}

              {/* Hometown crowd — this band is from this city */}
              {preview.homeFit.isHome && (
                <div className="snes-panel-inset" style={{
                  border: '2px solid var(--snes-green)',
                  padding: '8px 10px',
                  marginBottom: '16px',
                }}>
                  <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-green)', letterSpacing: 0, display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <PixelIcon name="home" size={12} /> {preview.homeFit.label} — {currentCity?.name} turns out (+{Math.round((preview.homeFit.multiplier - 1) * 100)}% crowd)
                  </span>
                </div>
              )}

              {/* Bill chemistry — how the bands on the bill get along (their
                  scenes/factions + shared history). Drama or tight bonds shift
                  the crowd; hostile pairs glow red. */}
              {(preview.lineupChem.mult !== 1 || preview.lineupChem.conflicts.length > 0) && (
                <div className="snes-panel-inset" style={{
                  border: `2px solid ${preview.lineupChem.hostile ? 'var(--snes-red)' : 'var(--snes-green)'}`,
                  padding: '8px 10px',
                  marginBottom: '16px',
                }}>
                  <div className="snes-pixel" style={{ fontSize: '11px', color: preview.lineupChem.hostile ? 'var(--snes-red)' : 'var(--snes-green)', letterSpacing: 0, marginBottom: preview.lineupChem.conflicts.length ? '6px' : 0, display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <PixelIcon name="guitar" size={12} /> Bill Chemistry {Math.round((preview.lineupChem.mult - 1) * 100) >= 0 ? '+' : ''}{Math.round((preview.lineupChem.mult - 1) * 100)}% crowd
                  </div>
                  {preview.lineupChem.conflicts.map((c, i) => (
                    <div key={i} className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', letterSpacing: 0, lineHeight: 1.6 }}>{c}</div>
                  ))}
                </div>
              )}

              {/* Faction standing — your headliner's scene pulls (or repels) a crowd */}
              {preview.factionAttPct !== 0 && (
                <div className="snes-panel-inset" style={{
                  border: `2px solid ${preview.factionAttPct >= 0 ? 'var(--snes-purple)' : 'var(--snes-red)'}`,
                  padding: '8px 10px',
                  marginBottom: '16px',
                }}>
                  <div className="snes-pixel" style={{ fontSize: '11px', color: preview.factionAttPct >= 0 ? 'var(--snes-purple)' : 'var(--snes-red)', letterSpacing: 0, display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <PixelIcon name="faction" size={12} /> Faction Standing {preview.factionAttPct >= 0 ? '+' : ''}{preview.factionAttPct}% crowd
                  </div>
                </div>
              )}

              {/* Synergies */}
              {preview.synergies.length > 0 && (
                <div style={{ marginBottom: '16px' }}>
                  <h4 className="snes-pixel btb-glow" style={{
                    fontSize: '11px',
                    color: 'var(--snes-green)',
                    margin: '0 0 8px',
                    textTransform: 'uppercase',
                    letterSpacing: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px'
                  }}>Synergies Firing <PixelIcon name="fire" size={12} /></h4>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {preview.synergies.map((synergy, idx) => {
                      const id = synergy.id ?? String(idx);
                      const open = expandedCombo === id;
                      return (
                        <button
                          key={id}
                          className="snes-pixel btb-pop"
                          onClick={() => { setExpandedCombo(open ? null : id); haptics.light(); }}
                          aria-expanded={open}
                          title={synergy.description}
                          style={{
                            padding: '6px 9px',
                            minHeight: '32px',
                            backgroundColor: open ? 'var(--snes-bg-3)' : 'var(--snes-bg-2)',
                            border: '2px solid var(--snes-green)',
                            color: 'var(--snes-green)',
                            fontSize: '11px',
                            letterSpacing: 0,
                            borderRadius: 0,
                            cursor: 'pointer'
                          }}
                        >
                          {synergy.name} (+{Math.round((synergy.multiplier - 1) * 100)}%)
                        </button>
                      );
                    })}
                  </div>
                  {/* Tap-to-reveal explainer — teaches what each combo did + why it fired */}
                  {expandedCombo && (() => {
                    const s = preview.synergies.find((x, i) => (x.id ?? String(i)) === expandedCombo);
                    if (!s) return null;
                    return (
                      <div className="snes-pixel" style={{ marginTop: '8px', padding: '8px 10px', backgroundColor: 'var(--snes-bg-2)', border: '2px solid var(--snes-green)', fontSize: '11px', lineHeight: 1.6, letterSpacing: 0 }}>
                        <div style={{ color: 'var(--snes-ink-dim)' }}>{s.description}</div>
                        <div style={{ marginTop: '6px', color: 'var(--snes-green)', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                          +{Math.round((s.multiplier - 1) * 100)}% crowd
                          {s.reputationBonus > 0 && <span style={{ color: 'var(--snes-gold)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>· +{s.reputationBonus} <PixelIcon name="fame" size={12} /> rep</span>}
                        </div>
                      </div>
                    );
                  })()}
                  {preview.reputationBonus > 0 && (
                    <div className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-gold)', letterSpacing: 0, marginTop: '6px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      +{preview.reputationBonus} <PixelIcon name="fame" size={12} /> rep from combos
                    </div>
                  )}
                </div>
              )}

              {/* Band traits this room + bill actually fire. Same summation the
                  resolver runs, so the list is the list. Silent when none fire —
                  swapping the venue or adding an opener is what lights them up. */}
              {preview.traitsFiring.length > 0 && (
                <div style={{ marginBottom: '16px' }}>
                  <h4 className="snes-pixel" style={{
                    fontSize: '11px',
                    color: 'var(--snes-cyan)',
                    margin: '0 0 8px',
                    textTransform: 'uppercase',
                    letterSpacing: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px'
                  }}>Traits Firing <PixelIcon name="sparkle" size={12} /></h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    {preview.traitsFiring.map((f, i) => (
                      <div
                        key={`${f.bandName}-${f.traitName}-${i}`}
                        title={f.blurb}
                        style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', lineHeight: 1.5 }}
                      >
                        {f.bandName} — <span className="snes-pixel" style={{ fontSize: '11px', letterSpacing: 0, color: 'var(--snes-cyan)' }}>{f.traitName}</span>
                      </div>
                    ))}
                  </div>
                  {preview.traitStress !== 0 && (
                    <div className="snes-pixel" style={{ fontSize: '11px', letterSpacing: 0, marginTop: '6px', color: preview.traitStress > 0 ? 'var(--snes-red)' : 'var(--snes-green)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      {preview.traitStress > 0 ? '+' : ''}{preview.traitStress} stress on the bill
                    </div>
                  )}
                </div>
              )}

              {/* Stats Grid */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '8px'
              }}>
                <div className="snes-panel-inset" style={{
                  padding: '12px'
                }}>
                  <div className="snes-pixel" style={{
                    fontSize: '11px',
                    color: 'var(--snes-ink-dim)',
                    marginBottom: '8px',
                    textTransform: 'uppercase',
                    letterSpacing: 0
                  }}>Expected Crowd</div>
                  <div className="snes-pixel" style={{ fontSize: '12px', color: 'var(--snes-ink)', lineHeight: 1.2 }}>
                    {preview.expectedAttendance}<span style={{ fontSize: '11px', color: 'var(--snes-ink-mute)' }}>/{preview.capacity}</span>
                  </div>
                  <div className="snes-progress" style={{
                    height: '8px',
                    marginTop: '8px'
                  }}>
                    <div
                      className="snes-progress__fill"
                      style={{
                        background: 'var(--snes-green)',
                        width: `${(preview.expectedAttendance / preview.capacity) * 100}%`
                      }}
                    />
                  </div>
                </div>

                <div className="snes-panel-inset" style={{
                  padding: '12px'
                }}>
                  <div className="snes-pixel" style={{
                    fontSize: '11px',
                    color: 'var(--snes-ink-dim)',
                    marginBottom: '8px',
                    textTransform: 'uppercase',
                    letterSpacing: 0
                  }}>Hype Multiplier</div>
                  <div className="snes-pixel" style={{ fontSize: '12px', color: 'var(--snes-ink)', lineHeight: 1.2 }}>
                    {preview.totalMultiplier.toFixed(2)}x
                  </div>
                </div>
              </div>

              {/* What the night BUILDS — the win-bar currencies. Money is only the
                  means; fans + reputation are what Classic/Speed are won with, and
                  both scale off the crowd. Without this the biggest number on the
                  screen (net profit) pointed the player away from winning. */}
              <div className="snes-panel-inset" style={{ padding: '10px 12px', marginTop: '12px' }}>
                <div className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: 0 }}>
                  What The Night Builds
                </div>
                <div style={{ display: 'flex', gap: '18px', alignItems: 'center' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px', color: 'var(--snes-ink-dim)' }}>
                    <PixelIcon name="fans" size={12} style={{ color: 'var(--snes-purple)' }} />
                    <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-purple)' }}>+{preview.expectedFans}</span>
                    fans
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px', color: 'var(--snes-ink-dim)' }}>
                    <PixelIcon name="fame" size={12} style={{ color: preview.isGouging ? 'var(--snes-red)' : 'var(--snes-gold)' }} />
                    <span className="snes-pixel" style={{ fontSize: '11px', color: preview.isGouging ? 'var(--snes-red)' : 'var(--snes-gold)' }}>+{preview.expectedRep}</span>
                    rep
                  </span>
                </div>
                {/* Say WHY the cred is down, or the drop reads as a bug. */}
                {preview.isGouging && (
                  <div style={{ marginTop: '7px', fontSize: '11px', fontStyle: 'italic', lineHeight: 1.35, color: 'var(--snes-red)' }}>
                    Word gets around at ${ticketPrice} a head — over ${FAIR_DOOR_PRICE} the scene docks your cred.
                  </div>
                )}
              </div>

              {/* Financial Breakdown */}
              <div style={{
                marginTop: '16px',
                paddingTop: '16px',
                borderTop: '2px solid var(--snes-line)'
              }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px' }}>
                    <span style={{ color: 'var(--snes-ink-dim)' }}>Gross Revenue</span>
                    <span className="snes-pixel" style={{ color: 'var(--snes-green)', fontSize: '11px' }}>+${preview.grossRevenue}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px' }}>
                    <span style={{ color: 'var(--snes-ink-dim)' }}>Venue Rent</span>
                    <span className="snes-pixel" style={{ color: 'var(--snes-red)', fontSize: '11px' }}>-${preview.venueCost}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px' }}>
                    <span style={{ color: 'var(--snes-ink-dim)' }}>
                      {preview.dealIsDoor
                        ? `Door split (${Math.round(DOOR_SPLIT_BAND_SHARE * 100)}% of the gate)`
                        : `Band Fees${selectedBands.length > 1 ? ` (×${selectedBands.length})` : ''}`}
                    </span>
                    <span className="snes-pixel" style={{ color: 'var(--snes-red)', fontSize: '11px' }}>{preview.dealIsDoor ? '≈' : ''}-${preview.bandCost}</span>
                  </div>
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingTop: '10px',
                    borderTop: '2px solid var(--snes-line)'
                  }}>
                    <span className="snes-pixel" style={{ color: 'var(--snes-ink)', fontSize: '11px' }}>Net Profit</span>
                    <span className="snes-pixel" style={{ fontSize: '11px', color: preview.netRevenue >= 0 ? 'var(--snes-green)' : 'var(--snes-red)' }}>
                      {preview.netRevenue >= 0 ? '+' : '-'}${Math.abs(preview.netRevenue)}
                    </span>
                  </div>
                  {/* The split is a RATE, so its dollar figure rides the crowd —
                      promo and hype push the door up and the bill's cut with it.
                      The 60% is exact and the Net still only moves upward, which
                      is the honest way to say "this number is a floor". */}
                  {preview.dealIsDoor && (
                    <p style={{ fontSize: '10px', color: 'var(--snes-ink-mute)', margin: '8px 0 0', lineHeight: 1.4 }}>
                      The {Math.round(DOOR_SPLIT_BAND_SHARE * 100)}% is fixed; the dollars aren't. A bigger night
                      pays more at the door and more to the bill — you keep the bar either way.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* When the show plays — explicit lead time so you know what to budget for. */}
        <div className="snes-panel-inset" style={{ padding: '10px 12px', marginBottom: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink)', letterSpacing: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
              <PixelIcon name="calendar" size={12} color="var(--snes-magenta)" /> When
            </span>
            <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-green)', letterSpacing: 0 }}>
              {leadTime === 1 ? 'plays next turn' : `plays in ${leadTime} turns`}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '4px' }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                onClick={() => { setLeadTime(n); haptics.light(); }}
                className="snes-pixel btb-press"
                aria-label={`Book ${n} turn${n > 1 ? 's' : ''} out`}
                style={{
                  flex: 1, minHeight: '36px', fontSize: '11px', letterSpacing: 0, cursor: 'pointer',
                  background: leadTime === n ? 'var(--snes-magenta)' : 'var(--snes-bg-3)',
                  color: leadTime === n ? 'var(--skin-on-accent, #f7efe0)' : 'var(--snes-ink-dim)',
                  border: leadTime === n ? '2px solid var(--snes-void)' : '2px solid var(--snes-line)',
                  boxShadow: 'inset 1px 1px 0 0 var(--snes-edge-lt)', borderRadius: 0,
                }}
              >{n}</button>
            ))}
          </div>
          <p style={{ fontSize: '10px', color: 'var(--snes-ink-mute)', margin: '8px 0 0', lineHeight: 1.4 }}>
            More turns out = more time for promo to build hype (and to save up for the night).
          </p>
        </div>
        </div>{/* end LEFT pane */}

        {/* RIGHT pane — the night at a glance + Book, pinned in view */}
        <div style={{ flex: '1 1 0', overflow: 'hidden', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {/* Booking-capacity ramp — how many shows you can have cooking at once.
              Starts at 1 (new promoter) and unlocks more slots as your scene grows. */}
          <div className="snes-panel-inset" style={{ padding: '8px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span className="snes-pixel" style={{ fontSize: '11px', color: atBookingCap ? 'var(--snes-red)' : 'var(--snes-cyan)', letterSpacing: 0, display: 'flex', alignItems: 'center', gap: '5px' }}>
              <PixelIcon name="clipboard" size={12} /> Booking slots {showsInPipeline}/{bookingSlots}
            </span>
            <span style={{ fontSize: '11px', color: 'var(--snes-ink-dim)' }}>
              {nextSlotRep != null ? `+1 slot at ${nextSlotRep} rep` : 'maxed out'}
            </span>
          </div>
          {preview ? (
            <div className="snes-panel" style={{ padding: '14px' }}>
              <div className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-green)', letterSpacing: 0, marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <PixelIcon name="sparkle" size={13} /> The Night
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--snes-ink-dim)', marginBottom: '6px' }}>
                <span>Crowd</span><span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink)' }}>{preview.expectedAttendance}/{preview.capacity}</span>
              </div>
              {/* Sits directly under Crowd (which it derives from) and ABOVE the money
                  rows, so the win-bar half of the trade is visible without scrolling
                  the rail on a short landscape screen. */}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--snes-ink-dim)', marginBottom: '8px' }}>
                <span>Builds</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                  <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-purple)', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                    <PixelIcon name="fans" size={11} />+{preview.expectedFans}
                  </span>
                  <span
                    className="snes-pixel"
                    style={{ fontSize: '11px', color: preview.isGouging ? 'var(--snes-red)' : 'var(--snes-gold)', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                    title={preview.isGouging ? `Over $${FAIR_DOOR_PRICE} at the door — the scene docks your cred` : undefined}
                  >
                    <PixelIcon name="fame" size={11} />+{preview.expectedRep}
                  </span>
                  {/* The other half of a door deal. You're paying money for this,
                      so it has to be visible in the same row as what money buys. */}
                  {preview.dealIsDoor && (
                    <span
                      className="snes-pixel"
                      style={{ fontSize: '11px', color: 'var(--snes-cyan)' }}
                      title="You carried the risk instead of the band. The scene keeps score."
                    >
                      +{DOOR_DEAL_DIY_POINTS} cred
                    </span>
                  )}
                </span>
              </div>
              {/* Net is the booking decision, so it comes straight after what the
                  night builds — inside the rail's first screen at 874×402, not
                  under the pinned Book button. The money it nets out sits below
                  it as a dimmer breakdown. */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '2px solid var(--snes-line)', paddingTop: '8px', marginBottom: '6px' }}>
                <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink)', letterSpacing: 0 }}>Net</span>
                <span className="snes-pixel" style={{ fontSize: '13px', letterSpacing: 0, color: preview.netRevenue >= 0 ? 'var(--snes-green)' : 'var(--snes-red)' }}>{netLabel}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', paddingLeft: '8px', borderLeft: '2px solid var(--snes-line)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', color: 'var(--snes-ink-mute)' }}>
                  <span>Door + bar</span><span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-green)' }}>${preview.grossRevenue}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', color: 'var(--snes-ink-mute)' }}>
                  <span>Costs</span><span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-red)' }}>-${preview.venueCost + preview.bandCost}</span>
                </div>
              </div>
              {preview.synergies.length > 0 && (
                <div className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-gold)', letterSpacing: 0, marginTop: '10px', display: 'flex', alignItems: 'center', gap: '5px' }}><PixelIcon name="fire" size={12} /> {preview.synergies.length} combo{preview.synergies.length > 1 ? 's' : ''} firing</div>
              )}
              {/* Traits are a room-and-bill decision, so the count rides the pinned
                  rail; the band—trait list itself is in the left panel. */}
              {preview.traitsFiring.length > 0 && (
                <div className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-cyan)', letterSpacing: 0, marginTop: '6px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <PixelIcon name="sparkle" size={12} /> {preview.traitsFiring.length} trait{preview.traitsFiring.length > 1 ? 's' : ''} firing
                </div>
              )}
              {/* Cash-flow timing: what leaves your balance NOW (rent + big-act
                  deposits) vs. the rest, paid from the door on show day. */}
              {upFrontDue > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: 'var(--snes-ink-dim)', marginTop: '10px' }}>
                  <span>Due at booking{bandDepositTotal > 0 ? ' (deposit)' : ''}</span>
                  <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-gold)' }}>${upFrontDue}</span>
                </div>
              )}
              <div style={{ fontSize: '10px', color: 'var(--snes-ink-mute)', marginTop: '10px', lineHeight: 1.4 }}>
                {leadTime === 1 ? 'Plays next turn' : `Plays in ${leadTime} turns`} · full breakdown on the left
              </div>
            </div>
          ) : (
            <div className="snes-panel-inset" style={{ padding: '18px', textAlign: 'center', color: 'var(--snes-ink-mute)', fontSize: '12px', lineHeight: 1.5 }}>
              Pick a lineup and a venue to see the night ahead.
            </div>
          )}

        {/* Transient booking stamp — pops off the Book button so the action
            visibly LANDS (the form reset used to be the only feedback). */}
        {justBooked && (
          <div className="snes-pixel btb-pop" role="status" style={{
            padding: '10px 12px',
            border: '2px solid var(--snes-gold)',
            backgroundColor: 'var(--snes-bg)',
            color: 'var(--snes-gold)',
            fontSize: '11px',
            letterSpacing: 0,
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            flexWrap: 'wrap'
          }}>
            <PixelIcon name="check" size={14} />
            BOOKED — {justBooked.playsIn === 1 ? 'plays next turn' : `plays in ${justBooked.playsIn} turns`}
            {justBooked.combos > 0 && (
              <span style={{ color: 'var(--snes-green)' }}>
                · {justBooked.combos} combo{justBooked.combos > 1 ? 's' : ''} locked in
              </span>
            )}
          </div>
        )}

          </div>

        {/* Book Show Button */}
        <button
          onClick={handleBookShow}
          disabled={!canBook}
          className={canBook ? 'snes-btn' : 'snes-btn snes-btn--ghost'}
          style={{
            width: '100%',
            padding: '16px',
            fontSize: '12px',
            minHeight: '44px',
            flexShrink: 0,
            opacity: 1,
            backgroundColor: canBook ? undefined : 'var(--snes-bg-2)',
            color: canBook ? 'var(--skin-on-accent, #f7efe0)' : 'var(--snes-ink-dim)'
          }}
        >
          <PixelIcon name="calendar" size={20} />
          {atBookingCap ? `${bookingSlots} slot${bookingSlots > 1 ? 's' : ''} full — let one play` :
           !selectedBands.length ? 'Pick a Band First' :
           !selectedVenue ? 'Pick a Venue' :
           (money < upFrontDue) ? `Can't cover the $${upFrontDue} deposit` :
           `Book This Show · ${netLabel}`}
        </button>
        </div>{/* end RIGHT pane */}
      </div>

      {/* The gear/upgrade shop, opened from the venue step above. Same modal the
          City map uses — one implementation, two doors. */}
      {upgradeVenue && (
        <VenueUpgradeModal
          venue={upgradeVenue}
          isOpen={true}
          onClose={() => setUpgradeVenueId(null)}
        />
      )}
    </div>
  );
};
