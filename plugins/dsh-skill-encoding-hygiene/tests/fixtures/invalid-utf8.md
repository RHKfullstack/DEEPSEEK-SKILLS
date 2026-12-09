# Invalid UTF-8 fixture

The next byte is not valid UTF-8. It is the raw byte 0x97, the cp1252 em dash with no UTF-8
lead in front of it:

—

A lenient decoder turns that byte into U+FFFD and the character is gone.

<!-- deliberate-mojibake-examples -->
