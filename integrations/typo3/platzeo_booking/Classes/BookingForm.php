<?php

declare(strict_types=1);

namespace Platzeo\Booking;

use Symfony\Component\DependencyInjection\Attribute\Autoconfigure;
use TYPO3\CMS\Core\Attribute\AsAllowedCallable;
use TYPO3\CMS\Core\Page\AssetCollector;
use TYPO3\CMS\Frontend\ContentObject\ContentObjectRenderer;

/** Renders the content element "platzeo Reservierung". */
#[Autoconfigure(public: true)]
final class BookingForm
{
    /** What platzeo accepts as the address of a restaurant. */
    private const SLUG = '/^[a-z0-9]+(?:-[a-z0-9]+)*$/';

    private ?ContentObjectRenderer $cObj = null;

    public function __construct(private readonly AssetCollector $assets) {}

    /** TYPO3 hands over the content element before it calls the method. */
    public function setContentObjectRenderer(ContentObjectRenderer $cObj): void
    {
        $this->cObj = $cObj;
    }

    #[AsAllowedCallable]
    public function render(): string
    {
        $slug = strtolower(trim((string)($this->cObj?->data['platzeo_restaurant'] ?? '')));
        if (strlen($slug) > 63 || !preg_match(self::SLUG, $slug)) {
            return '';
        }
        $this->assets->addJavaScript('platzeo-widget', 'https://www.platzeo.de/widget.js', ['async' => 'async']);
        return '<div data-platzeo-booking="' . $slug . '"></div>';
    }
}
