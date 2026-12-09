extends Control
# Fixture credits screen. Exists so the gate can prove an in-game credit surface
# is recorded; the real project renders these strings from the string table.

const CREDITS := [
    "Starling Sans - Northwind Type - SIL Open Font License 1.1 - https://openfontlicense.org",
    "Wooden crate base colour - Ana Ruiz - CC BY-SA 4.0 - https://opengameart.org/content/wooden-crate",
]

func _ready() -> void:
    for line in CREDITS:
        $List.add_item(line)
