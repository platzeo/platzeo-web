<?php

/**
 * @license GPL-2.0-or-later
 */

defined('_JEXEC') or die;

use Joomla\CMS\Extension\PluginInterface;
use Joomla\CMS\Factory;
use Joomla\CMS\Plugin\PluginHelper;
use Joomla\DI\Container;
use Joomla\DI\ServiceProviderInterface;
use Platzeo\Plugin\Content\Platzeo\Extension\Platzeo;

return new class () implements ServiceProviderInterface {
    public function register(Container $container): void
    {
        $container->set(
            PluginInterface::class,
            static function (): Platzeo {
                $plugin = new Platzeo((array) PluginHelper::getPlugin('content', 'platzeo'));
                $plugin->setApplication(Factory::getApplication());

                return $plugin;
            }
        );
    }
};
