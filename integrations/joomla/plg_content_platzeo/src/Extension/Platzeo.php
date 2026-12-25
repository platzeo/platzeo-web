<?php

/**
 * @license GPL-2.0-or-later
 */

namespace Platzeo\Plugin\Content\Platzeo\Extension;

defined('_JEXEC') or die;

use Joomla\CMS\Event\Content\ContentPrepareEvent;
use Joomla\CMS\Plugin\CMSPlugin;
use Joomla\Event\SubscriberInterface;

/**
 * Puts the booking form of a restaurant where an article or a module says
 * {platzeo}, or {platzeo alte-muehle} for another restaurant than the one
 * in the settings of the plugin.
 */
final class Platzeo extends CMSPlugin implements SubscriberInterface
{
    /** What platzeo accepts as the address of a restaurant. */
    private const SLUG = '/^[a-z0-9]+(?:-[a-z0-9]+)*$/';

    /** Alone in a paragraph, as an editor writes it, the paragraph goes too. */
    private const TAG = '/<p>\s*\{platzeo(?:\s+([^{}]*))?\}\s*<\/p>|\{platzeo(?:\s+([^{}]*))?\}/i';

    public static function getSubscribedEvents(): array
    {
        return ['onContentPrepare' => 'putForm'];
    }

    public function putForm(ContentPrepareEvent $event): void
    {
        $item = $event->getItem();

        // Not in the search index: the form is no text.
        if ($event->getContext() === 'com_finder.indexer' || !isset($item->text) || stripos($item->text, '{platzeo') === false) {
            return;
        }

        $item->text = preg_replace_callback(self::TAG, function (array $match): string {
            $slug = strtolower(trim(strip_tags(($match[1] ?? '') . ($match[2] ?? '')))) ?: strtolower(trim((string) $this->params->get('restaurant', '')));

            if (\strlen($slug) > 63 || !preg_match(self::SLUG, $slug)) {
                return '';
            }

            $this->getApplication()->getDocument()->getWebAssetManager()
                ->registerAndUseScript('plg_content_platzeo.widget', 'https://www.platzeo.de/widget.js', [], ['async' => true]);

            return '<div data-platzeo-booking="' . $slug . '"></div>';
        }, $item->text);
    }
}
