extends Node
## Engine scaffold, unchanged: gameplay reads the keyboard directly and waits on the animation.

func _input(event):
	if Input.is_key_pressed(KEY_SPACE):
		get_parent().start_jump()
	if event.keyCode == KEY_J:
		get_parent().start_attack()
