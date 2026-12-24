<?php

defined('TYPO3') or die();

use TYPO3\CMS\Core\Utility\ExtensionManagementUtility;

$texts = 'LLL:EXT:platzeo_booking/Resources/Private/Language/locallang.xlf:';

ExtensionManagementUtility::addTCAcolumns('tt_content', [
    'platzeo_restaurant' => [
        'label' => $texts . 'restaurant',
        'description' => $texts . 'restaurant.description',
        'config' => [
            'type' => 'input',
            'size' => 40,
            'max' => 63,
            'eval' => 'trim,lower',
            'required' => true,
            'placeholder' => 'alte-muehle',
        ],
    ],
]);

ExtensionManagementUtility::addRecordType(
    [
        'label' => $texts . 'title',
        'description' => $texts . 'description',
        'value' => 'platzeo_booking',
        'icon' => 'platzeo-booking',
        'group' => 'forms',
    ],
    '--div--;LLL:EXT:core/Resources/Private/Language/Form/locallang_tabs.xlf:general,--palette--;;general,platzeo_restaurant,'
    . '--div--;LLL:EXT:core/Resources/Private/Language/Form/locallang_tabs.xlf:access,--palette--;;hidden,--palette--;;access',
);
