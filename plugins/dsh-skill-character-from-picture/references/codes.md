# What every gate code refuses

Part of the `character-from-picture` skill. `<base>` and every other path mean the same as in its SKILL.md.

## Codes

| Code | Gate | Refuses |
|---|---|---|
| T1 picture | turnaround | a view missing, not a PNG, not cut out, empty or too wide |
| T2 back | turnaround | the back is not the front seen from behind (mirrored outlines under 90%) |
| T3 sides | turnaround | the left and the right are not one character turned (under 90%) |
| T4 lines | turnaround | fewer than 4 landmarks, one missing, or one more than 2% of the height apart between views |
| T5 colour | turnaround | a view has a colour area the front does not have |
| T6 yes | turnaround | the owner's words missing, or a view changed after their yes |
| T7 made | turnaround | a view is a picture a program made, such as a render |
| T8 one side | turnaround | no `oneSided` list, a flipped view not declared in `mirror`, or a mirror of a character with a part on one side |
| U1 overlap | part map | one area claimed by two parts |
| U2 left over | part map | more than 2% of a view in no part |
| U3 empty | part map | a part with no pixels in a view not marked hidden |
| U4 seed | part map | a seed outside the character or on a line; an empty or repeated list |
| U5 stale | part map | the turnaround did not pass, or changed after it ran |
| C0 order | stage | the stage before has not passed, or the round is of another model or sheet |
| C1 shape | stage | a part under 90% overlap (whole 95%, blockout 85%) |
| C2 missing | stage | the sheet has it here and the model does not, or the model falls short of the outline |
| C3 extra | stage | the model has it where the sheet does not, or sticks out of the outline |
| C4 colour | stage | colours off overall, or one area the wrong colour |
| C5 dirt | stage | specks or noise where the sheet is clean |
| C6 detail | stage | the sheet has eyes, a pattern or lines and the model is blank there |
| C7 lines | stage | the drawn lines match under 80% |
| C8 size | stage | an edge of a part more than 2% of the height off (4% in the blockout) |
| C9 rounds | stage | twelve failed rounds without the owner's words for more |
| C10 boxes | stage | after the blockout, a part still made of a few boxes, balls or tubes, not built from the sheet |
| K1 to K5 | character | the sheet, the parts, the stages, the model now, the exports (Step 7) |
