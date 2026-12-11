#!/bin/sh
set -eu
cd /var/www/html
rm -f bootstrap/cache/packages.php bootstrap/cache/services.php bootstrap/cache/config.php
php artisan package:discover --ansi --no-interaction
if [ "${RUN_MIGRATIONS:-false}" = "true" ]; then
  php artisan migrate --force --no-interaction
  php artisan db:seed --force --no-interaction --class=Database\\Seeders\\DatabaseSeeder
fi
php artisan config:cache --no-interaction
php artisan route:cache --no-interaction
php artisan view:cache --no-interaction
if [ "${1:-}" = "serve" ]; then
  php-fpm -D
  exec nginx -g 'daemon off;'
fi
exec "$@"
