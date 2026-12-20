# Clips and living bodies

Part of the `game-engine-godot` skill. `<base>` and every other path mean the same as in its SKILL.md.

## Step 4: Measure the clips, then write the numbers down

`measure-clips.gd` prints two things for every clip:

- `moves`: the ground speed at which the planted foot stands still. Play the clip at
  `body speed / clip speed`, or the feet slide.
- `strike`: the moment the hand is fastest. Put the damage there. It is not the start of the clip.

A long weapon peaks a little after the hand does. Look at the frames around the strike and correct it.

Measured on the KayKit Adventurers pack:

| Clip | Value |
|---|---|
| `Running_A` | 4.4 m/s forward |
| `Running_B` | 2.3 m/s forward |
| `Walking_A` | 0.74 m/s forward |
| `Running_Strafe_Left`, `Running_Strafe_Right` | 4.4 m/s at 60 degrees from the front, not 90 |

The same pack, once imported:

- The model faces +Z. The character's own right is -X.
- Every clip arrives with looping off. Turn it on for idle, run, strafe and block.
- Every weapon, shield and hat is attached and visible. Hide the ones this character does not carry.

## Step 5: Make the body live

Switching from one clip to the next makes a puppet. `body.gd` in the template builds the whole graph. Keep
all of this when you change it or write your own:

1. **Blend everything.** Use an `AnimationTree` with an `AnimationNodeBlendTree`. Movement is a
   `AnimationNodeBlendSpace2D`; attacks, hits and dodges are `AnimationNodeOneShot` with a fade in
   near 0.09 s and a fade out near 0.14 s.
2. **Use two slots in turn** for attacks, and two for hits. One blow then blends into the next. With a
   single slot, a combo or a second hit snaps back to the start. When several strike the same body at
   once, feel one blow for each 0.18 s, or the slots are used again before they have blended.
3. **Cover every direction.** Three clips played forwards and backwards give six directions. Pick the
   nearest, turn the hips through the rest of the angle, and turn the spine back by the same amount.
   The legs go where the body goes while the chest stays on the opponent.
4. **Let go of the action clip** as soon as the body is free to walk. Otherwise the legs stay in the
   attack pose while the body glides. Never fade out a shot that is still fading in: it jumps.
5. **Filter the guard pose** to the spine, arms and head, so the legs keep walking under a raised
   shield. Do the same for a hit that does not stop the body, such as a blocked one.
6. **Follow with the head.** `LookAtModifier3D` on the head bone, limited to about 130 degrees.
7. **Move what hangs.** A rigid cape needs a vertex shader that lags more the lower the point is, fed
   with the body's speed and turn.
8. **Make contact felt.** Both fighters freeze for 0.05 to 0.09 s on a hit. Add a push, a flash,
   sparks, a small camera shake and a sound.
9. **Follow the real speed.** When a wall stops the body, remove that part of the velocity before it
   drives the legs.

Set `callback_mode_process` to manual and call `advance()` yourself. The freeze then stops the
animation too, and a fast blade can be sampled several times in one tick.

An opponent needs its own will: it reacts late, blocks or dodges some blows, circles, waits, and
strikes back after it is hit. One that stands still while it is beaten is a target, not an opponent.
