<?php

return [
    'default' => 'mysql',
    'connections' => [
        'mysql' => [
            'driver' => 'mysql',
            'host' => env('DB_HOST', '127.0.0.1'),
            'database' => env('DB_DATABASE', 'shop'),
            'options' => [
                PDO::ATTR_TIMEOUT => 0.2,
            ],
        ],
    ],
];
