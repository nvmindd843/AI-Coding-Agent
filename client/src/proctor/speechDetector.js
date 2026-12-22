/**
 * Is someone talking, judged from one short audio tick (about 100 ms)?
 *
 * Input per tick: `rms` (overall loudness, 0..1) and `voiceRatio` (the share of
 * the sound's energy between about 300 and 3400 Hz, where speech lives).
 *
 *   - loud means well above this room's own noise floor, which is learned and
 *     follows the room (a fan, a distant street) rather than a fixed volume;
 *   - voice-like means most of the energy is in the speech band, which a
 *     keyboard click or a bump on the desk is not;
 *   - and at least 2 of the last 3 ticks must agree, so a single click does not
 *     count and typing does not add up to "talking".
 *
 * It cannot tell whose voice it is, or whether it is speech on a video. That is
 * what a person watching the clip is for.
 */
export function createSpeechDetector({ minRms = 0.012, ratio = 3, voiceRatioMin = 0.55 } = {}) {
  let floor = null;
  const recent = [];
  return {
    push({ rms, voiceRatio }) {
      if (floor === null) floor = Math.max(rms, 0.002);
      // Follow quiet down quickly and up slowly; never let loud speech raise the floor.
      if (rms < floor) floor += (rms - floor) * 0.2;
      else if (rms < floor * 2) floor += (rms - floor) * 0.01;
      const loud = rms > Math.max(minRms, floor * ratio) && voiceRatio >= voiceRatioMin;
      recent.push(loud);
      if (recent.length > 3) recent.shift();
      return recent.filter(Boolean).length >= 2;
    },
    get floor() {
      return floor;
    },
  };
}
