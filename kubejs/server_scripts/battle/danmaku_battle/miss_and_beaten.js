// Beaten-on-defeat is handled by Youkai's Homecoming when
// common.danmaku_battle.applyBeatenOnDefeat is true
// (common.danmaku_battle.beatenDurationTicks for duration).
// This pack-side tick poll is retired: YH 75286e639+ restores
// life/bomb on last hit, so life/bomb==0 is no longer a valid defeat signal.
