<?php

declare(strict_types=1);

namespace App;

final class Example
{
    public function label(int $id): string
    {
        return 'item-' . $id;
    }
}
