<?php

defined('TYPO3') or die();

use TYPO3\CMS\Core\Utility\ExtensionManagementUtility;

// In every site, without a set or a static template to include.
ExtensionManagementUtility::addTypoScriptSetup(
    'tt_content.platzeo_booking = USER
tt_content.platzeo_booking.userFunc = Platzeo\Booking\BookingForm->render'
);
