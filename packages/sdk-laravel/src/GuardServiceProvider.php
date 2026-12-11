<?php

namespace Nche\Guard;

use Illuminate\Support\Facades\Blade;
use Illuminate\Support\ServiceProvider;

class GuardServiceProvider extends ServiceProvider
{
    public function boot(): void
    {
        $this->loadViewsFrom(__DIR__.'/../resources/views', 'guard');
        Blade::directive('guard', function ($expression) {
            return "<?php echo \\Nche\\Guard\\Renderer::notice({$expression}); ?>";
        });
        $this->app['router']->aliasMiddleware('guard', GuardMiddleware::class);
    }
}
