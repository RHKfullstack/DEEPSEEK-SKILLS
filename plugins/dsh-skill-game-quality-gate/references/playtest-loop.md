# The playtest loop

Written for this skill after the ideas of the `game-loop` skill of
[awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) (Apache-2.0). Playing a build and
feeding what happened back into the next change beat plain agentic coding by 14.6 points on
[PlaytestArena](https://arxiv.org/abs/2605.28258), a benchmark of browser games.

## One pass

1. **Play it like a newcomer.** Start the file you would hand over, not the editor, from its menu, with the real keys, taps or
   mouse. Never call the game's functions to skip a part.
2. **Write down what happened**, not what should have: the first hesitation, a hint that misleads, a move that always wins, how
   long a loss takes to get back to the interesting part.
3. **Pick one thing**, the worst. Broken play and lost progress come first, then what makes the next minute dull or unfair.
4. **Change it**, as small as it can be.
5. **Play the same part again**, with the same seed or save, and one other part. Better: keep it. Not better: undo your own
   change, play again, and try another way. Never undo the owner's work.

Log every pass as one line in `.work/playtest.md`: what was seen, what changed, better or not.

Do 3 passes for a small game or a small change, and 8 for a whole game, unless the owner says otherwise. Stop early when a pass finds
nothing worth changing. Looks and sounds follow the owner's words: a pass may make a hit clearer, but it never
changes the style, a character, the story or the rules the owner chose. Ask for those.

## What to try

| Game | Try |
|---|---|
| any | lose on purpose, then start again with the key you were holding; pause in a busy moment; play without sound |
| fight, action | press early, late and twice; stand still and only hit; only run away |
| platform | jump early, at the edge, a moment late, and while landing |
| idle, RPG, builder | the first purchase; spend to zero; close and reopen; claim twice; an old save in the new build |
| puzzle, tactics | a wrong move and undo; a second seed; a board that cannot be won |
| 3D | walk into every corner; turn while the camera is against a wall |
| player against player | two clients at once; one leaves in the middle and comes back; both hit in the same moment |
| phone | a small upright screen; a thumb over the buttons; a call in the middle |

Use a copy of a save, never the player's own. Never use a live shop or real accounts.

## Look while it moves

Take a picture at the opening, in a busy moment and at the end, and 8 to 12 frames around one hit. A single good picture says
nothing about play. Look for a warning that comes too late, words over the fight, a fighter hidden behind another, a result
nobody can see.

## Say what was really tested

A script that plays perfectly proves the game can be won, not that a person enjoys it. Say "I played it with a script" and never
call it a player test. Tell the owner the passes done, the most useful change, and what only they can judge on their own device.
