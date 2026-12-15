import { DEFAULT_ICON_PACK, normalizeIconPack, UI_NEUTRAL } from './iconPacks.js';

export const BRAND_ICONS = {
  team: `<svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="30" height="30" rx="8" fill="#0f62fe"/><circle cx="12" cy="12.5" r="3.6" fill="#fff"/><circle cx="21" cy="13.5" r="3" fill="#fff" opacity="0.85"/><path d="M5.6 24.5c.6-3.9 3.2-6.2 6.4-6.2s5.8 2.3 6.4 6.2z" fill="#fff"/><path d="M19.6 24.5c-.2-2.2-1-4-2.3-5.2.9-.6 2.1-.9 3.7-.9 2.8 0 4.9 2 5.4 6.1z" fill="#fff" opacity="0.85"/></svg>`,
  grid: `<!-- Generator: Adobe Illustrator 24.0.3, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<svg width="22" height="22" fill="currentColor" aria-hidden="true" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px"
	 viewBox="0 0 32 32" style="enable-background:new 0 0 32 32;" xml:space="preserve">
<style type="text/css">
	.st0{fill:none;}
</style>
<rect class="st0"/>
<rect x="14" y="4" width="4" height="4"/>
<rect x="4" y="4" width="4" height="4"/>
<rect x="24" y="4" width="4" height="4"/>
<rect x="14" y="14" width="4" height="4"/>
<rect x="4" y="14" width="4" height="4"/>
<rect x="24" y="14" width="4" height="4"/>
<rect x="14" y="24" width="4" height="4"/>
<rect x="4" y="24" width="4" height="4"/>
<rect x="24" y="24" width="4" height="4"/>
</svg>`,
  compass: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><style>.cls-1{fill:none;}</style></defs><title>compass</title><path d="M16,4A12,12,0,1,1,4,16,12,12,0,0,1,16,4m0-2A14,14,0,1,0,30,16,14,14,0,0,0,16,2Z"/><path d="M23,10.41,21.59,9l-4.3,4.3a3,3,0,0,0-4,4L9,21.59,10.41,23l4.3-4.3a3,3,0,0,0,4-4ZM17,16a1,1,0,1,1-1-1A1,1,0,0,1,17,16Z"/><circle cx="16" cy="7.5" r="1.5"/><rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/></svg>`,
  shield: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <polygon points="14 16.59 11.41 14 10 15.41 14 19.41 22 11.41 20.59 10 14 16.59"/>
  <path d="M16,30,9.8242,26.7071A10.9818,10.9818,0,0,1,4,17V4A2.0021,2.0021,0,0,1,6,2H26a2.0021,2.0021,0,0,1,2,2V17a10.9818,10.9818,0,0,1-5.8242,9.7071ZM6,4V17a8.9852,8.9852,0,0,0,4.7656,7.9423L16,27.7333l5.2344-2.791A8.9852,8.9852,0,0,0,26,17V4Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/>
</svg>`,
  spark: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }

      .cls-1, .cls-2 {
        stroke-width: 0px;
      }
    </style>
  </defs>
  <path class="cls-2" d="m19,22v-2h1v-7h-1v-2h4v2h-1v7h1v2h-4Z"/>
  <path class="cls-2" d="m15.5005,22h2l-3.5005-11h-3l-3.4966,11h1.9988l.6018-2h4.7781l.6184,2Zm-4.7947-4l1.6284-5.4111.2559-.0024,1.6736,5.4136h-3.5579Z"/>
  <polygon class="cls-2" points="32 4 28 4 28 0 26 0 26 4 22 4 22 6 26 6 26 10 28 10 28 6 32 6 32 4"/>
  <rect class="cls-2" x="30" y="12"/>
  <rect class="cls-2" x="18" y="0" width="2" height="2"/>
  <polygon class="cls-2" points="32 32 0 32 0 0 14 0 14 2 2 2 2 30 30 30 30 18 32 18 32 32"/>
  <rect id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;" class="cls-1" width="32" height="32"/>
</svg>`
};

export const ASSISTANT_ICONS = {
  spark: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }

      .cls-1, .cls-2 {
        stroke-width: 0px;
      }
    </style>
  </defs>
  <path class="cls-2" d="m19,22v-2h1v-7h-1v-2h4v2h-1v7h1v2h-4Z"/>
  <path class="cls-2" d="m15.5005,22h2l-3.5005-11h-3l-3.4966,11h1.9988l.6018-2h4.7781l.6184,2Zm-4.7947-4l1.6284-5.4111.2559-.0024,1.6736,5.4136h-3.5579Z"/>
  <polygon class="cls-2" points="32 4 28 4 28 0 26 0 26 4 22 4 22 6 26 6 26 10 28 10 28 6 32 6 32 4"/>
  <rect class="cls-2" x="30" y="12"/>
  <rect class="cls-2" x="18" y="0" width="2" height="2"/>
  <polygon class="cls-2" points="32 32 0 32 0 0 14 0 14 2 2 2 2 30 30 30 30 18 32 18 32 32"/>
  <rect id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;" class="cls-1" width="32" height="32"/>
</svg>`,
  bot: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <title>bot</title>
  <rect x="18" y="10"/>
  <rect x="12" y="10" width="2" height="2"/>
  <path d="M26,20H21V18h1a2.0023,2.0023,0,0,0,2-2V12h2V10H24V8a2.0023,2.0023,0,0,0-2-2H20V2H18V6H14V2H12V6H10A2.0023,2.0023,0,0,0,8,8v2H6v2H8v4a2.0023,2.0023,0,0,0,2,2h1v2H6a2.0023,2.0023,0,0,0-2,2v8H6V22H26v8h2V22A2.0023,2.0023,0,0,0,26,20ZM10,8H22v8H10Zm3,10h6v2H13Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1" width="32" height="32"/>
</svg>`,
  brain: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }

      .cls-1, .cls-2 {
        stroke-width: 0px;
      }
    </style>
  </defs>
  <path class="cls-2" d="m29.312,22.9189c1.1042-2.1201,1.688-4.5127,1.688-6.9189C31,7.729,24.271,1,16,1c-3.3738,0-6.5815,1.1191-9.2046,3.1665-.2441-.106-.5125-.1665-.7954-.1665-1.1045,0-2,.8955-2,2s.8955,2,2,2,2-.8955,2-2c0-.0762-.0142-.1489-.0225-.2227,2.2812-1.7964,5.0793-2.7773,8.0225-2.7773.9727,0,1.9172.1157,2.8293.3193-3.3938.9258-5.8994,4.0273-5.8994,7.7109,0,.7891.1167,1.5503.332,2.27-.6985-.2021-1.4285-.3306-2.1919-.3306-3.7039,0-6.8191,2.5342-7.7256,5.957-.218-.9424-.3445-1.9189-.3445-2.9268,0-2.1162.4919-4.1328,1.4619-5.9951l-1.7739-.9238c-1.1042,2.1201-1.688,4.5127-1.688,6.9189,0,8.271,6.729,15,15,15,3.3738,0,6.5815-1.1191,9.2046-3.1665.2441.106.5125.1665.7954.1665,1.1045,0,2-.8955,2-2s-.8955-2-2-2-2,.8955-2,2c0,.0762.0142.1489.0225.2231-1.0796.8496-2.2776,1.5098-3.5493,1.9771.3315-.6641.5269-1.4072.5269-2.2002,0-1.6304-.7959-3.0669-2.0068-3.9805.0457-.3472.0769-.6978.0769-1.0498,0-.7856-.1257-1.54-.3381-2.2573.6995.2012,1.4346.3179,2.198.3179,3.7039,0,6.8191-2.5342,7.7256-5.957.218.9424.3445,1.9189.3445,2.9268,0,2.1162-.4919,4.1328-1.4619,5.9951l1.7739.9238Zm-17.7935,5.2646c-1.8389-.6807-3.49-1.7529-4.8325-3.1338-1.0366-1.1143-1.616-2.5527-1.616-4.0801,0-3.3081,2.6917-6,6-6s6,2.6919,6,6c0,.0498-.0125.0977-.0134.1475-.3413-.0737-.6936-.1172-1.0566-.1172-2.7571,0-5,2.2432-5,5,0,.7861.1924,1.5234.5186,2.1836Zm7.4814-2.1836c0,1.6543-1.3457,3-3,3s-3-1.3457-3-3,1.3457-3,3-3,3,1.3457,3,3Zm1.9299-8.9697c-3.3083,0-6-2.6919-6-6s2.6917-6,6-6c1.4294,0,2.7422.5039,3.7742,1.3418.3027.2739.5918.561.8677.8618.8479,1.0352,1.3582,2.3569,1.3582,3.7964,0,3.3081-2.6917,6-6,6Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;" class="cls-1"/>
</svg>`,
  orbit: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox="0 0 32 32">
  <!-- Generator: Adobe Illustrator 30.0.0, SVG Export Plug-In . SVG Version: 2.1.1 Build 123)  -->
  <defs>
    <style>
      .st0 {
        fill: none;
      }
    </style>
  </defs>
  <path d="M26,20c-.9421,0-1.7739.4453-2.3243,1.1266l-14.4392-5.0535,14.3519-4.3056c.5466.7434,1.4202,1.2324,2.4116,1.2324,1.6543,0,3-1.3457,3-3s-1.3457-3-3-3c-1.6034,0-2.9057,1.2674-2.985,2.8514l-14.1704,4.2511,5.1461-6.2897c.3169.1141.6535.1872,1.0093.1872,1.6543,0,3-1.3457,3-3s-1.3457-3-3-3-3,1.3457-3,3c0,.5677.1675,1.0934.4426,1.5466l-5.4332,6.6406c-.3169-.1141-.6536-.1871-1.0094-.1871-1.6543,0-3,1.3457-3,3s1.3457,3,3,3c.3558,0,.6924-.073,1.0094-.1872l5.4333,6.6404c-.2751.4532-.4427.9789-.4427,1.5468,0,1.6543,1.3457,3,3,3s3-1.3457,3-3-1.3457-3-3-3c-.3559,0-.6926.073-1.0096.1873l-4.9651-6.0688,13.9758,4.8918c.0056,1.6495,1.3481,2.9898,2.999,2.9898,1.6543,0,3-1.3457,3-3s-1.3457-3-3-3h0ZM26,9c.5518,0,1,.4487,1,1s-.4482,1-1,1-1-.4487-1-1,.4482-1,1-1ZM15,4c.5513,0,1,.4487,1,1s-.4487,1-1,1-1-.4487-1-1,.4487-1,1-1ZM16,27c0,.5518-.4487,1-1,1s-1-.4482-1-1,.4487-1,1-1,1,.4482,1,1ZM5,16c0-.5513.4487-1,1-1s1,.4487,1,1-.4487,1-1,1-1-.4487-1-1ZM26,24c-.5518,0-1-.4482-1-1s.4482-1,1-1,1,.4482,1,1-.4482,1-1,1Z"/>
  <rect id="__x3C_Transparent_Rectangle_x3E_" class="st0"/>
</svg>`,
  compass: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><style>.cls-1{fill:none;}</style></defs><title>compass</title><path d="M16,4A12,12,0,1,1,4,16,12,12,0,0,1,16,4m0-2A14,14,0,1,0,30,16,14,14,0,0,0,16,2Z"/><path d="M23,10.41,21.59,9l-4.3,4.3a3,3,0,0,0-4,4L9,21.59,10.41,23l4.3-4.3a3,3,0,0,0,4-4ZM17,16a1,1,0,1,1-1-1A1,1,0,0,1,17,16Z"/><circle cx="16" cy="7.5" r="1.5"/><rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/></svg>`
};

export const CARBON_UI_ICONS = {
  // Carbon "network--3" (Apache-2.0): the neutral `diagram` icon, the entry point to live architecture diagrams.
  diagram: `<svg width="20" height="20" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M30,30H22V22h8Zm-6-2h4V24H24Z"/><path d="M20,27H8A6,6,0,0,1,8,15h2v2H8a4,4,0,0,0,0,8H20Z"/><path d="M20,20H12V12h8Zm-6-2h4V14H14Z"/><path d="M24,17H22V15h2a4,4,0,0,0,0-8H12V5H24a6,6,0,0,1,0,12Z"/><path d="M10,10H2V2h8ZM4,8H8V4H4Z"/></svg>`,
  // Carbon "information" (Apache-2.0): the info toggletip next to a label that needs a one-line explanation.
  information: `<svg width="16" height="16" fill="currentColor" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M17 22 17 14 13 14 13 16 15 16 15 22 12 22 12 24 20 24 20 22 17 22z"/><path d="M16,8a1.5,1.5,0,1,0,1.5,1.5A1.5,1.5,0,0,0,16,8Z"/><path d="M16,30A14,14,0,1,1,30,16,14,14,0,0,1,16,30ZM16,4A12,12,0,1,0,28,16,12,12,0,0,0,16,4Z"/></svg>`,
  // Carbon "draggable" (Apache-2.0): six-dot handle on explicit reorder lists.
  draggable: `<svg width="16" height="16" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="10" y="6" width="4" height="4"/><rect x="18" y="6" width="4" height="4"/><rect x="10" y="14" width="4" height="4"/><rect x="18" y="14" width="4" height="4"/><rect x="10" y="22" width="4" height="4"/><rect x="18" y="22" width="4" height="4"/></svg>`,
  // Carbon "terminal" and "code" (Apache-2.0): neutral icons for coding-agent clients (agentClients.js).
  terminal: `<svg width="16" height="16" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M26,4H6A2,2,0,0,0,4,6V26a2,2,0,0,0,2,2H26a2,2,0,0,0,2-2V6A2,2,0,0,0,26,4Zm0,2v4H6V6ZM6,26V12H26V26Z" transform="translate(0 0.01)"/><polygon points="10.76 16.18 13.58 19.01 10.76 21.84 12.17 23.25 16.41 19.01 12.17 14.77 10.76 16.18"/></svg>`,
  code: `<svg width="16" height="16" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><polygon points="31 16 24 23 22.59 21.59 28.17 16 22.59 10.41 24 9 31 16"/><polygon points="1 16 8 9 9.41 10.41 3.83 16 9.41 21.59 8 23 1 16"/><rect x="5.91" y="15" width="20.17" height="2" transform="translate(-3.6 27.31) rotate(-75)"/></svg>`,
  activity: `<svg width="20" height="20" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M16,30A14,14,0,1,1,30,16,14,14,0,0,1,16,30ZM16,4A12,12,0,1,0,28,16,12,12,0,0,0,16,4Z"/><polygon points="20.59 22 15 16.41 15 7 17 7 17 15.58 22 20.59 20.59 22"/></svg>`,
  team: `<svg width="16" height="16" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <title>user--multiple</title>
  <path d="M30,30H28V25a5.0057,5.0057,0,0,0-5-5V18a7.0078,7.0078,0,0,1,7,7Z"/>
  <path d="M22,30H20V25a5.0059,5.0059,0,0,0-5-5H9a5.0059,5.0059,0,0,0-5,5v5H2V25a7.0082,7.0082,0,0,1,7-7h6a7.0082,7.0082,0,0,1,7,7Z"/>
  <path d="M20,2V4a5,5,0,0,1,0,10v2A7,7,0,0,0,20,2Z"/>
  <path d="M12,4A5,5,0,1,1,7,9a5,5,0,0,1,5-5m0-2a7,7,0,1,0,7,7A7,7,0,0,0,12,2Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/>
</svg>`,
  connect: `<svg width="16" height="16" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><style>.cls-1{fill:none;}</style></defs><title>bolt</title><path d="M11.61,29.92a1,1,0,0,1-.6-1.07L12.83,17H8a1,1,0,0,1-1-1.23l3-13A1,1,0,0,1,11,2H21a1,1,0,0,1,.78.37,1,1,0,0,1,.2.85L20.25,11H25a1,1,0,0,1,.9.56,1,1,0,0,1-.11,1l-13,17A1,1,0,0,1,12,30,1.09,1.09,0,0,1,11.61,29.92ZM17.75,13l2-9H11.8L9.26,15h5.91L13.58,25.28,23,13Z"/><rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1" transform="translate(32 32) rotate(-180)"/></svg>`,
  settings: `<svg width="18" height="18" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><style>.cls-1{fill:none;}</style></defs><title>settings</title><path d="M27,16.76c0-.25,0-.5,0-.76s0-.51,0-.77l1.92-1.68A2,2,0,0,0,29.3,11L26.94,7a2,2,0,0,0-1.73-1,2,2,0,0,0-.64.1l-2.43.82a11.35,11.35,0,0,0-1.31-.75l-.51-2.52a2,2,0,0,0-2-1.61H13.64a2,2,0,0,0-2,1.61l-.51,2.52a11.48,11.48,0,0,0-1.32.75L7.43,6.06A2,2,0,0,0,6.79,6,2,2,0,0,0,5.06,7L2.7,11a2,2,0,0,0,.41,2.51L5,15.24c0,.25,0,.5,0,.76s0,.51,0,.77L3.11,18.45A2,2,0,0,0,2.7,21L5.06,25a2,2,0,0,0,1.73,1,2,2,0,0,0,.64-.1l2.43-.82a11.35,11.35,0,0,0,1.31.75l.51,2.52a2,2,0,0,0,2,1.61h4.72a2,2,0,0,0,2-1.61l.51-2.52a11.48,11.48,0,0,0,1.32-.75l2.42.82a2,2,0,0,0,.64.1,2,2,0,0,0,1.73-1L29.3,21a2,2,0,0,0-.41-2.51ZM25.21,24l-3.43-1.16a8.86,8.86,0,0,1-2.71,1.57L18.36,28H13.64l-.71-3.55a9.36,9.36,0,0,1-2.7-1.57L6.79,24,4.43,20l2.72-2.4a8.9,8.9,0,0,1,0-3.13L4.43,12,6.79,8l3.43,1.16a8.86,8.86,0,0,1,2.71-1.57L13.64,4h4.72l.71,3.55a9.36,9.36,0,0,1,2.7,1.57L25.21,8,27.57,12l-2.72,2.4a8.9,8.9,0,0,1,0,3.13L27.57,20Z" transform="translate(0 0)"/><path d="M16,22a6,6,0,1,1,6-6A5.94,5.94,0,0,1,16,22Zm0-10a3.91,3.91,0,0,0-4,4,3.91,3.91,0,0,0,4,4,3.91,3.91,0,0,0,4-4A3.91,3.91,0,0,0,16,12Z" transform="translate(0 0)"/><rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/></svg>`,
  spark: `<svg width="20" height="20" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }

      .cls-1, .cls-2 {
        stroke-width: 0px;
      }
    </style>
  </defs>
  <path class="cls-2" d="m19,22v-2h1v-7h-1v-2h4v2h-1v7h1v2h-4Z"/>
  <path class="cls-2" d="m15.5005,22h2l-3.5005-11h-3l-3.4966,11h1.9988l.6018-2h4.7781l.6184,2Zm-4.7947-4l1.6284-5.4111.2559-.0024,1.6736,5.4136h-3.5579Z"/>
  <polygon class="cls-2" points="32 4 28 4 28 0 26 0 26 4 22 4 22 6 26 6 26 10 28 10 28 6 32 6 32 4"/>
  <rect class="cls-2" x="30" y="12"/>
  <rect class="cls-2" x="18" y="0" width="2" height="2"/>
  <polygon class="cls-2" points="32 32 0 32 0 0 14 0 14 2 2 2 2 30 30 30 30 18 32 18 32 32"/>
  <rect id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;" class="cls-1" width="32" height="32"/>
</svg>`,
  copy: `<svg width="14" height="14" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><style>.cls-1{fill:none;}</style></defs><title>copy</title><path d="M28,10V28H10V10H28m0-2H10a2,2,0,0,0-2,2V28a2,2,0,0,0,2,2H28a2,2,0,0,0,2-2V10a2,2,0,0,0-2-2Z" transform="translate(0)"/><path d="M4,18H2V4A2,2,0,0,1,4,2H18V4H4Z" transform="translate(0)"/><rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/></svg>`,
  pin: `<svg width="14" height="14" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><style>.cls-1{fill:none;}</style></defs><title>pin</title><path d="M28.59,13.31,30,11.9,20,2,18.69,3.42,19.87,4.6,8.38,14.32,6.66,12.61,5.25,14l5.66,5.68L2,28.58,3.41,30l8.91-8.91L18,26.75l1.39-1.42-1.71-1.71L27.4,12.13ZM16.26,22.2,9.8,15.74,21.29,6,26,10.71Z" transform="translate(0)"/><rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/></svg>`,
  pinFilled: `<svg width="14" height="14" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="M28.5858,13.3137,30,11.9,20,2,18.6858,3.415l1.1858,1.1857L8.38,14.3225,6.6641,12.6067,5.25,14l5.6572,5.6773L2,28.5831,3.41,30l8.9111-8.9087L18,26.7482l1.3929-1.414L17.6765,23.618l9.724-11.4895Z" transform="translate(0)"/>
  <rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/>
</svg>`,
  check: `<svg width="13" height="13" fill="currentColor" aria-hidden="true" id="Layer_1" data-name="Layer 1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <polygon points="13 24 4 15 5.414 13.586 13 21.171 26.586 7.586 28 9 13 24"/>
  <rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/>
</svg>`,
  pencil: `<!-- Generator: Adobe Illustrator 24.0.3, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<svg width="13" height="13" fill="currentColor" aria-hidden="true" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px"
	 viewBox="0 0 32 32" style="enable-background:new 0 0 32 32;" xml:space="preserve">
<style type="text/css">
	.st0{fill:none;}
</style>
<title>edit</title>
<rect x="2" y="26"/>
<path d="M25.4,9c0.8-0.8,0.8-2,0-2.8c0,0,0,0,0,0l-3.6-3.6c-0.8-0.8-2-0.8-2.8,0c0,0,0,0,0,0l-15,15V24h6.4L25.4,9z M20.4,4L24,7.6
	l-3,3L17.4,7L20.4,4z M6,22v-3.6l10-10l3.6,3.6l-10,10H6z"/>
<rect id="_Transparent_Rectangle_" class="st0" width="32" height="32"/>
</svg>`
};

export const APP_ICONS = {
  paver: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" id="Layer_1" data-name="Layer 1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path id="ai-agent" d="M16,31c-1.6543,0-3-1.3457-3-3,0-1.3037.8359-2.416,2-2.8291v-4.6104c-.1479-.0859-.2876-.1914-.4141-.3184l-.7012-.7012-3.1738,3.1748c.1855.3896.2891.8252.2891,1.2842,0,1.6543-1.3457,3-3,3s-3-1.3457-3-3,1.3457-3,3-3c.4658,0,.9072.1064,1.3008.2969l3.1694-3.1699-.7129-.7129c-.1265-.126-.2324-.2656-.3179-.4141h-4.6108c-.4126,1.1641-1.5249,2-2.8286,2-1.6543,0-3-1.3457-3-3s1.3457-3,3-3c1.3037,0,2.416.8359,2.8286,2h4.6104c.0859-.1479.1919-.2876.3184-.4141l.7061-.7061-3.1719-3.1724c-.3916.1875-.8296.2925-1.2915.2925-1.6543,0-3-1.3457-3-3s1.3457-3,3-3,3,1.3457,3,3c0,.4629-.1055.9019-.2935,1.2939l3.1709,3.1719.7085-.7085c.1265-.1265.2661-.2324.4141-.3184v-4.6104c-1.1641-.4126-2-1.5249-2-2.8286,0-1.6543,1.3457-3,3-3s3,1.3457,3,3c0,1.3037-.8359,2.416-2,2.8286v4.6104c.1484.0859.2871.1919.4141.3184l.7129.7129,3.1699-3.1694c-.1904-.3936-.2969-.835-.2969-1.3008,0-1.6543,1.3457-3,3-3s3,1.3457,3,3-1.3457,3-3,3c-.459,0-.8945-.1035-1.2842-.2891l-3.1748,3.1738.7012.7012c.127.1265.2324.2661.3184.4141h4.6104c.4131-1.1641,1.5254-2,2.8291-2,1.6543,0,3,1.3457,3,3s-1.3457,3-3,3c-1.3037,0-2.416-.8359-2.8291-2h-4.6104c-.0859.1484-.1914.2871-.3184.4141l-.708.708,3.1719,3.1719c.3916-.1885.8311-.2939,1.2939-.2939,1.6543,0,3,1.3457,3,3s-1.3457,3-3,3-3-1.3457-3-3c0-.4619.1045-.9004.292-1.291l-3.1719-3.1729-.7061.7061c-.127.127-.2656.2324-.4141.3184v4.6104c1.1641.4131,2,1.5254,2,2.8291,0,1.6543-1.3457,3-3,3ZM16,27c-.5513,0-1,.4482-1,1s.4487,1,1,1,1-.4482,1-1-.4487-1-1-1ZM24,23c-.5518,0-1,.4482-1,1s.4482,1,1,1,1-.4482,1-1-.4482-1-1-1ZM8,23c-.5513,0-1,.4482-1,1s.4487,1,1,1,1-.4482,1-1-.4487-1-1-1ZM16,13.1714l-2.8286,2.8286,2.8286,2.8281,2.8281-2.8281-2.8281-2.8286ZM28,15c-.5518,0-1,.4487-1,1s.4482,1,1,1,1-.4487,1-1-.4482-1-1-1ZM4,15c-.5513,0-1,.4487-1,1s.4487,1,1,1,1-.4487,1-1-.4487-1-1-1ZM24,7c-.5518,0-1,.4487-1,1s.4482,1,1,1,1-.4487,1-1-.4482-1-1-1ZM8,7c-.5513,0-1,.4487-1,1s.4487,1,1,1,1-.4487,1-1-.4487-1-1-1ZM16,3c-.5513,0-1,.4487-1,1s.4487,1,1,1,1-.4487,1-1-.4487-1-1-1Z"/>
  <rect id="Transparent_Rectangle" data-name="Transparent Rectangle" class="cls-1"/>
</svg>`,
  watsonx: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="m26,24c-1.1046,0-2,.8954-2,2,0,.0764.0142.1488.0225.2229-2.2808,1.7963-5.0792,2.7771-8.0225,2.7771-4.2617,0-8-3.9722-8-8.5,0-4.687,3.813-8.5,8.5-8.5h.5v-2h-.5c-5.7896,0-10.5,4.7104-10.5,10.5,0,1.8839.5304,3.6896,1.4371,5.2565-2.7133-2.3843-4.4371-5.869-4.4371-9.7565,0-2.1152.4917-4.1328,1.4619-5.9956l-1.7744-.9238c-1.104,2.1211-1.6875,4.5137-1.6875,6.9194,0,8.271,6.729,15,15,15,3.3744,0,6.5818-1.1193,9.2048-3.1662.244.106.5123.1662.7952.1662,1.1046,0,2-.8954,2-2s-.8954-2-2-2Z"/>
  <rect x="11" y="20" transform="translate(33 9) rotate(90)"/>
  <rect x="19" y="10" width="2" height="2" transform="translate(31 -9) rotate(90)"/>
  <path d="m16,1c-3.3744,0-6.5818,1.1193-9.2048,3.1662-.244-.106-.5123-.1662-.7952-.1662-1.1046,0-2,.8954-2,2s.8954,2,2,2,2-.8954,2-2c0-.0764-.0142-.1488-.0225-.2229,2.2808-1.7963,5.0792-2.7771,8.0225-2.7771,4.2617,0,8,3.9722,8,8.5,0,4.687-3.813,8.5-8.5,8.5h-.5v2h.5c5.7896,0,10.5-4.7104,10.5-10.5,0-1.8853-.5322-3.6917-1.4401-5.2593,2.715,2.3843,4.4401,5.8704,4.4401,9.7593,0,2.1152-.4917,4.1328-1.4619,5.9956l1.7744.9238c1.104-2.1211,1.6875-4.5137,1.6875-6.9194C31,7.729,24.271,1,16,1Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;" class="cls-1" width="32" height="32"/>
</svg>`,
  orchestrate: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="m27.9248,19.4282c-1.123,1.6104-2.9641,2.5718-4.9248,2.5718-2.1233,0-4.0464-1.0874-5.1438-2.9092l-1.7129,1.0322c1.4624,2.4277,4.0256,3.877,6.8567,3.877,1.4231,0,2.7925-.3911,3.9922-1.0835-2.3442,3.6958-6.4814,6.0835-10.9922,6.0835-5.7104,0-10.8347-3.8184-12.4617-9.2852l-1.917.5703c1.8774,6.3086,7.79,10.7148,14.3787,10.7148s12.5012-4.4062,14.3787-10.7148l-2.4539-.8569Z"/>
  <circle cx="30" cy="16" r="2"/>
  <circle cx="2" cy="16" r="2"/>
  <circle cx="16" cy="16" r="2"/>
  <path d="m16,1C9.4114,1,3.4988,5.4062,1.6213,11.7148l2.4539.8569c1.123-1.6104,2.9641-2.5718,4.9248-2.5718s3.8018.9614,4.9248,2.5718l1.6406-1.144c-1.4971-2.1465-3.9514-3.4277-6.5654-3.4277-1.4231,0-2.7925.3911-3.9922,1.0835,2.3442-3.6953,6.4814-6.0835,10.9922-6.0835,5.7104,0,10.8347,3.8184,12.4617,9.2852l1.917-.5703c-1.8774-6.3086-7.79-10.7148-14.3787-10.7148Z"/>
  <g id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;">
    <rect class="cls-1" x="0"/>
  </g>
</svg>`,
  quantum: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" id="Layer_1" data-name="Layer 1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path id="quantum--computer" d="M27,4v2h-2v7h-2v8h-2v9h-2v-3h-2v3h-2v-3h-2v3h-2v-9h-2v-8h-2v-7h-2v-2h7v-2h2v2h4v-2h2v2h7ZM16,25h3v-4h-6v4h3ZM21,19v-6h-10v6h10ZM23,11v-5h-14v5h14Z"/>
  <rect id="Transparent_Rectangle" data-name="Transparent Rectangle" class="cls-1"/>
</svg>`,
  openshift: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><style>.cls-1{fill:none;}</style></defs><title>logo--openshift</title><path d="M26.4612,15.7968A12.1352,12.1352,0,0,0,25.2821,11.48L29,10.13a11.9879,11.9879,0,0,0-1.0281-1.7382l-1.7431.635a11.9884,11.9884,0,0,0-21.71,7.9129l1.7477-.6412a12.19,12.19,0,0,0,.3309,1.9846L2.8838,19.6384A12.1451,12.1451,0,0,0,4.7565,23.7l1.9663-.7163.0026.0039a11.8856,11.8856,0,0,0,4.67,3.8909A12.013,12.013,0,0,0,27.34,21.0743a11.8725,11.8725,0,0,0,1.08-5.992Zm-2.92,3.4967a7.8,7.8,0,0,1-10.3533,3.7744,7.7207,7.7207,0,0,1-2.2714-1.6128l-1.9846.7235a7.84,7.84,0,0,1-2.0742-3.9895l.0009-.0008,3.7242-1.3566a7.8175,7.8175,0,0,1-.1232-2.0653l-1.7517.6362A7.7729,7.7729,0,0,1,19.7645,8.94h.0067a7.7442,7.7442,0,0,1,2.2646,1.615L23.78,9.921a7.8014,7.8014,0,0,1,1.229,1.6558l-3.71,1.3595a7.8245,7.8245,0,0,1,.9766,4.3882l1.9685-.7151A7.6714,7.6714,0,0,1,23.5411,19.2935Z"/><rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/></svg>`,
  codeengine: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="M22,20v7.923c0,.595-.482,1.077-1.077,1.077h-11.846c-.595,0-1.077-.482-1.077-1.077v-4.923H2v-2h6v-4.923c0-.595.482-1.077,1.077-1.077h3.923v2h-3v10h10v-7h2ZM13,8H2v2h11v-2ZM29,17c.553,0,1-.447,1-1V4c0-.552-.447-1-1-1h-12c-.553,0-1,.448-1,1v12c0,.553.447,1,1,1h12M18,5h10v10h-10V5Z"/>
  <rect id="_x3C_Transparent_Rectangle_x3E_" class="cls-1"/>
</svg>`,
  infrastructure: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="m23.4141,22l-13.4141-13.4141V2H2v8h6.5859l13.4141,13.4141v6.5859h8v-8h-6.5859ZM8,8h-4V4h4v4Zm20,20h-4v-4h4v4Z"/>
  <path d="m30,6c0-2.2056-1.7944-4-4-4-1.8584,0-3.4106,1.2798-3.8579,3h-9.1421v2h9.1421c.3638,1.3989,1.4592,2.4941,2.8579,2.8579v9.1421h2v-9.1421c1.7202-.4473,3-1.9995,3-3.8579Zm-4,2c-1.103,0-2-.8975-2-2s.897-2,2-2,2,.8975,2,2-.897,2-2,2Z"/>
  <path d="m19,25h-9.1421c-.3638-1.3989-1.4592-2.4941-2.8579-2.8579v-9.1421h-2v9.1421c-1.7202.4473-3,1.9995-3,3.8579,0,2.2056,1.7944,4,4,4,1.8584,0,3.4106-1.2798,3.8579-3h9.1421v-2Zm-13,3c-1.103,0-2-.8975-2-2s.897-2,2-2,2,.8975,2,2-.897,2-2,2Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;" class="cls-1"/>
</svg>`,
  observability: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="M26,15h5v2h-5v-2ZM26,23h5v2h-5v-2ZM18,17.18l-2.59-2.59-1.41,1.41,4,4,6-6-1.41-1.41-4.59,4.59ZM18,25.18l-2.59-2.59-1.41,1.41,4,4,6-6-1.41-1.41-4.59,4.59ZM11,25h-2.5c-3.0327,0-5.5-2.4678-5.5-5.5,0-2.8779,2.25-5.2852,5.1231-5.4795l.8769-.0205.0493-.8701c.4395-4.0645,3.8579-7.1299,7.9507-7.1299,3.0596,0,5.8066,1.7031,7.169,4.4448l1.791-.8906c-1.7031-3.4258-5.1358-5.5542-8.96-5.5542-4.8477,0-8.938,3.4399-9.8218,8.124-3.5234.6294-6.1782,3.7246-6.1782,7.376,0,4.1357,3.3643,7.5,7.5,7.5h2.5v-2Z"/>
  <rect id="_x3C_Transparent_Rectangle_x3E_" class="cls-1"/>
</svg>`,
  security: `<!-- Generator: Adobe Illustrator 25.4.1, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<svg width="22" height="22" fill="currentColor" aria-hidden="true" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px"
	 viewBox="0 0 32 32" style="enable-background:new 0 0 32 32;" xml:space="preserve">
<style type="text/css">
	.st0{fill:none;}
</style>
<path id="_x3C_Path_x3E__00000043425793413296290420000018093581292944339895_" d="M30,18v5.5c0,1.5-0.9,2.8-2.3,3.5L26,27.8
	L24.3,27c-1.4-0.6-2.3-2-2.3-3.5V18H30 M32,16H20v7.5c0,2.2,1.3,4.3,3.4,5.3L26,30l2.6-1.2c2.1-1,3.4-3,3.4-5.3V16L32,16z"/>
<path d="M16,25H7.5C3.4,25,0,21.6,0,17.5c0-3.7,2.7-6.7,6.2-7.4C7.1,5.4,11.2,2,16,2c5.5,0,10,4.5,10,10h-2c0-4.4-3.6-8-8-8
	c-4.1,0-7.5,3.1-8,7.1L8,12L7.1,12C4.2,12.2,2,14.6,2,17.5c0,3,2.5,5.5,5.5,5.5H16V25z"/>
<rect id="_x3C_Transparent_Rectangle_x3E__589_" class="st0"/>
</svg>`,
  cloudability: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <rect x="10" y="13"/>
  <rect x="10" y="18" width="12" height="2"/>
  <path d="M30,6.4141,28.5859,5l-3.35,3.35A12.0812,12.0812,0,0,0,23.65,6.7637L27,3.4141,25.5859,2,21.9766,5.6094A11.9792,11.9792,0,0,0,5.6094,21.9766L2,25.5859,3.4141,27l3.35-3.35A12.0812,12.0812,0,0,0,8.35,25.2363L5,28.5859,6.4141,30l3.6093-3.6094A11.9792,11.9792,0,0,0,26.3906,10.0234ZM16,26A10,10,0,1,1,26,16,10.0114,10.0114,0,0,1,16,26Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1" width="32" height="32"/>
</svg>`,
  schematics: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><style>.cls-1{fill:none;}</style></defs><title>schematics</title><path d="M27,19.001A4.0056,4.0056,0,0,0,22.9991,15H9.0011A2.0031,2.0031,0,0,1,7,12.9991V9.858A3.9949,3.9949,0,0,0,9.8581,7h12.284a4,4,0,1,0,0-2H9.8581A3.9916,3.9916,0,1,0,5,9.858v3.1411A4.0057,4.0057,0,0,0,9.0011,17h13.998A2.003,2.003,0,0,1,25,19.001V22H22v3H9.8581a4,4,0,1,0,0,2H22v3h8V22H27ZM26,4a2,2,0,1,1-2,2A2.0019,2.0019,0,0,1,26,4ZM4,6A2,2,0,1,1,6,8,2.0019,2.0019,0,0,1,4,6ZM6,28a2,2,0,1,1,2-2A2.002,2.002,0,0,1,6,28Zm22-4v4H24V24Z"/><rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/></svg>`,
  power: `<!-- Generator: Adobe Illustrator 26.3.1, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<svg width="22" height="22" fill="currentColor" aria-hidden="true" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px"
	 viewBox="0 0 32 32" style="enable-background:new 0 0 32 32;" xml:space="preserve">
<style type="text/css">
	.st0{fill:none;}
</style>
<path d="M16,25c-2,0-4-0.7-5.6-2l1.3-1.6c1.3,1,2.8,1.5,4.4,1.5c3.9,0,7-3.1,7-7c0-0.3,0-0.7-0.1-1l2-0.3C25,15.1,25,15.6,25,16
	C25,21,21,25,16,25z"/>
<path d="M7.1,17.3C7,16.9,7,16.4,7,16c0-5,4-9,9-9c2,0,4,0.7,5.6,2l-1.3,1.6C19.1,9.5,17.6,9,16,9c-3.9,0-7,3.1-7,7
	c0,0.3,0,0.7,0.1,1L7.1,17.3z"/>
<circle cx="23" cy="27" r="1"/>
<circle cx="9" cy="20" r="1"/>
<circle cx="23" cy="12" r="1"/>
<circle cx="16" cy="16" r="2"/>
<circle cx="9" cy="5" r="1"/>
<path d="M16,30C8.3,30,2,23.7,2,16c0-3.7,1.5-7.3,4.1-9.9l1.4,1.4C5.2,9.8,4,12.8,4,16c0,6.6,5.4,12,12,12c1.4,0,2.8-0.2,4.1-0.7
	l0.7,1.9C19.3,29.7,17.6,30,16,30z"/>
<path d="M25.9,25.9l-1.4-1.4c2.3-2.3,3.5-5.3,3.5-8.5c0-6.6-5.4-12-12-12c-1.4,0-2.8,0.2-4.1,0.7l-0.7-1.9C12.7,2.3,14.4,2,16,2
	c7.7,0,14,6.3,14,14C30,19.7,28.5,23.3,25.9,25.9z"/>
<rect id="_x3C_Transparent_Rectangle_x3E__589_" class="st0"/>
</svg>`,
  satellite: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: #1c1c1c;
      }

      .cls-2 {
        fill: none;
      }
    </style>
  </defs>
  <circle id="circle-bottom" class="cls-1" cx="9" cy="20" r="2"/>
  <path id="circle-center" class="cls-1" d="M16,20a4,4,0,1,1,4-4A4.0118,4.0118,0,0,1,16,20Zm0-6a2,2,0,1,0,2,2A2.0059,2.0059,0,0,0,16,14Z"/>
  <circle id="circle-top" class="cls-1" cx="23" cy="12" r="2"/>
  <path d="M16,31a.9988.9988,0,0,1-.5039-.1357l-12-7A1.0008,1.0008,0,0,1,3,23V9a.9994.9994,0,0,1,.4961-.8638l12-7a1,1,0,0,1,1.0078,0l12,7L27.4961,9.8638,16,3.1577,5,9.5742V22.4258l11,6.417,11-6.417V15h2v8a1.0008,1.0008,0,0,1-.4961.8643l-12,7A.9988.9988,0,0,1,16,31Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-2"/>
</svg>`,
  registry: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="M17,13V6H8V22H24V13ZM10,8h5v5H10Zm0,7h5v5H10Zm12,5H17V15h5Z" transform="translate(0 0)"/>
  <path d="M28,11H19V2h9ZM21,9h5V4H21Z" transform="translate(0 0)"/>
  <path d="M28,20H26v2h2v6H4V22H6V20H4a2.0024,2.0024,0,0,0-2,2v6a2.0024,2.0024,0,0,0,2,2H28a2.0024,2.0024,0,0,0,2-2V22A2.0024,2.0024,0,0,0,28,20Z" transform="translate(0 0)"/>
  <circle cx="7" cy="25" r="1"/>
  <rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/>
</svg>`,
  storage: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="M9,12V10H4a2,2,0,0,0-2,2V28a2,2,0,0,0,2,2H20a2,2,0,0,0,2-2V19H20v9H4V12" transform="translate(0 0)"/>
  <path d="M22,12H14V4h8ZM12,4v8a2,2,0,0,0,2,2h8a2,2,0,0,0,2-2V4a2,2,0,0,0-2-2H14A2,2,0,0,0,12,4Z" transform="translate(0 0)"/>
  <path d="M14,18v4H10V18h4M8,18v4a2,2,0,0,0,2,2h4a2,2,0,0,0,2-2V18a2,2,0,0,0-2-2H10A2,2,0,0,0,8,18Z" transform="translate(0 0)"/>
  <path d="M28,17v2H26V17h2m-4-1v4a1,1,0,0,0,1,1h4a1,1,0,0,0,1-1V16a1,1,0,0,0-1-1H25A1,1,0,0,0,24,16Z" transform="translate(0 0)"/>
  <rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1"/>
</svg>`,
  partner: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M8,9a4,4,0,1,1,4-4A4,4,0,0,1,8,9ZM8,3a2,2,0,1,0,2,2A2,2,0,0,0,8,3Z"/><path d="M24,9a4,4,0,1,1,4-4A4,4,0,0,1,24,9Zm0-6a2,2,0,1,0,2,2A2,2,0,0,0,24,3Z"/><path d="M26,30H22a2,2,0,0,1-2-2V21h2v7h4V19h2V13a1,1,0,0,0-1-1H20.58L16,20l-4.58-8H5a1,1,0,0,0-1,1v6H6v9h4V21h2v7a2,2,0,0,1-2,2H6a2,2,0,0,1-2-2V21a2,2,0,0,1-2-2V13a3,3,0,0,1,3-3h7.58L16,16l3.42-6H27a3,3,0,0,1,3,3v6a2,2,0,0,1-2,2v7A2,2,0,0,1,26,30Z"/></svg>`,
  kubernetes: `<!-- Generator: Adobe Illustrator 26.3.1, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<svg width="22" height="22" fill="currentColor" aria-hidden="true" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px"
	 viewBox="0 0 32 32" style="enable-background:new 0 0 32 32;" xml:space="preserve">
<style type="text/css">
	.st0{fill:none;}
</style>
<path d="M16,23c-0.2,0-0.4,0-0.5-0.1l-5-3C10.2,19.7,10,19.4,10,19v-6c0-0.4,0.2-0.7,0.5-0.9l5-3C15.6,9,15.8,9,16,9
	c0.2,0,0.4,0,0.5,0.1l5,3c0.3,0.2,0.5,0.5,0.5,0.9v6c0,0.4-0.2,0.7-0.5,0.9l-5,3C16.4,23,16.2,23,16,23z M12,18.4l4,2.4l4-2.4v-4.9
	l-4-2.4l-4,2.4V18.4z"/>
<path d="M16,31c-0.2,0-0.3,0-0.5-0.1l-12-7C3.2,23.7,3,23.4,3,23V9c0-0.4,0.2-0.7,0.5-0.9l12-7C15.7,1,15.8,1,16,1
	c0.2,0,0.3,0,0.5,0.1l12,7l-1,1.7L16,3.2L5,9.6v12.9l11,6.4l11-6.4V15h2v8c0,0.4-0.2,0.7-0.5,0.9l-12,7C16.3,31,16.2,31,16,31z"/>
<rect id="_x3C_Transparent_Rectangle_x3E__589_" class="st0"/>
</svg>`,
  classic: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <rect x="18" y="26"/>
  <rect x="18" y="21" width="12" height="2"/>
  <rect x="18" y="16" width="12" height="2"/>
  <path d="M14,25H9.5A7.4964,7.4964,0,0,1,8.1782,10.124,10,10,0,0,1,28,12H26a7.999,7.999,0,0,0-15.9507-.87l-.09.8335L9.123,12.02A5.4962,5.4962,0,0,0,9.5,23H14Z" transform="translate(0 0)"/>
  <rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1" width="32" height="32"/>
</svg>`,
  transit: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="m12.5,7.5l-1.4-1.4,3.5-3.5c.8-.8,2.1-.8,2.8,0l3.5,3.5-1.4,1.4-3.5-3.5-3.5,3.5Z"/>
  <path d="m19.5,24.5l1.4,1.4-3.5,3.5c-.8.8-2.1.8-2.8,0l-3.5-3.5,1.4-1.4,3.5,3.5,3.5-3.5Z"/>
  <path d="m24.5,12.5l1.4-1.4,3.5,3.5c.8.8.8,2.1,0,2.8l-3.5,3.5-1.4-1.4,3.5-3.5-3.5-3.5Z"/>
  <path d="m7.5,19.5l-1.4,1.4-3.5-3.5c-.8-.8-.8-2.1,0-2.8l3.5-3.5,1.4,1.4-3.5,3.5,3.5,3.5Z"/>
  <path d="m26,24c-.2,0-.3,0-.5.1l-6.1-6.1c.8-1.2.8-2.8,0-4l6.1-6.1c.2.1.3.1.5.1,1.1,0,2-.9,2-2s-.9-2-2-2-2,.9-2,2c0,.2,0,.3.1.5l-6.1,6.1c-1.2-.8-2.8-.8-4,0l-6.1-6.1c.1-.2.1-.3.1-.5,0-1.1-.9-2-2-2s-2,.9-2,2,.9,2,2,2c.2,0,.3,0,.5-.1l6.1,6.1c-.8,1.2-.8,2.8,0,4l-6.1,6.1c-.2-.1-.3-.1-.5-.1-1.1,0-2,.9-2,2s.9,2,2,2,2-.9,2-2c0-.2,0-.3-.1-.5l6.1-6.1c1.2.8,2.8.8,4,0l6.1,6.1c0,.2-.1.3-.1.5,0,1.1.9,2,2,2s2-.9,2-2-.9-2-2-2Zm-10-6c-1.1,0-2-.9-2-2s.9-2,2-2,2,.9,2,2-.9,2-2,2Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;" class="cls-1"/>
</svg>`,
  projects: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="m30,18h-10v6.4678c0,1.9229,1.1231,3.6973,2.8613,4.5195l2.1387,1.0127,2.1387-1.0127c1.7383-.8223,2.8613-2.5967,2.8613-4.5195v-6.4678h0Zm-5,9.7861l-1.2832-.6074c-1.043-.4932-1.7168-1.5576-1.7168-2.7109v-4.4678h6v4.4678c0,1.1533-.6738,2.2178-1.7168,2.7109l-1.2832.6074h0Z"/>
  <path d="m17,18H5c-1.1045,0-2,.8954-2,2v5c0,1.1045.8955,2,2,2h12v-2H5v-5h12v-2h0Z"/>
  <path d="m27,4h-5c-1.1045,0-2,.8954-2,2v9h2V6h5v9h2V6c0-1.1046-.8955-2-2-2h0Z"/>
  <path d="m15,4H5c-1.1045,0-2,.8954-2,2v7c0,1.1045.8955,2,2,2h10c1.1045,0,2-.8955,2-2v-7c0-1.1046-.8955-2-2-2h0ZM5,13v-7h10v7H5Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;" class="cls-1"/>
</svg>`,
  automation: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><style>.cls-1{fill:none;}</style></defs><title>data-share</title><path d="M5,25V15.8281l-3.5859,3.586L0,18l6-6,6,6-1.4141,1.4141L7,15.8281V25H19v2H7A2.0024,2.0024,0,0,1,5,25Z" transform="translate(0 0)"/><path d="M24,22h4a2.002,2.002,0,0,1,2,2v4a2.002,2.002,0,0,1-2,2H24a2.002,2.002,0,0,1-2-2V24A2.002,2.002,0,0,1,24,22Zm4,6V24H23.9985L24,28Z" transform="translate(0 0)"/><path d="M27,6v9.1719l3.5859-3.586L32,13l-6,6-6-6,1.4141-1.4141L25,15.1719V6H13V4H25A2.0024,2.0024,0,0,1,27,6Z" transform="translate(0 0)"/><rect x="2" y="6"/><rect x="2" y="2" width="8" height="2"/><rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1" width="32" height="32"/></svg>`,
  sap: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="m9,21H3c-1.1028,0-2-.8972-2-2v-6c0-1.1028.8972-2,2-2h6c1.1028,0,2,.8972,2,2v6c0,1.1028-.8972,2-2,2ZM3,13v6h6v-6s-6,0-6,0Z"/>
  <path d="m11.6926,29.3245c-3.0789-.9945-5.7393-3.0491-7.4912-5.7853l1.6846-1.0784c1.5022,2.3466,3.7827,4.1082,6.4214,4.9606l-.6147,1.9031Z"/>
  <circle cx="19" cy="27" r="1"/>
  <path d="m29,31h-13c-1.1028,0-2-.8972-2-2v-4c0-1.1028.8972-2,2-2h13c1.1028,0,2,.8972,2,2v4c0,1.1028-.8972,2-2,2Zm-13-6v4h13v-4s-13,0-13,0Z"/>
  <path d="m26.8896,21h2.1848c.6057-1.5889.9255-3.29.9255-5,0-.6719-.0642-1.3384-.1592-2h-2.0269c.1106.6592.186,1.3262.186,2,0,1.7549-.3867,3.4297-1.1104,5Z"/>
  <path d="m25.5,12h-6.5c-.5522,0-1-.4478-1-1V4c0-.5522.4478-1,1-1h12c.3828,0,.7319.2185.8994.5629.0675.1389.1006.2884.1006.4371,0,.22-.0725.4382-.2136.6178l-5.5,7c-.1897.2413-.4795.3822-.7864.3822Zm-5.5-2h5.0139l3.9287-5h-8.9426v5Z"/>
  <path d="m5.886,9.5392l-1.6846-1.0784C6.7915,4.4153,11.2021,2,16,2v2c-4.1125,0-7.8936,2.0707-10.114,5.5392Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;" class="cls-1"/>
</svg>`,
  finance: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" id="Icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="M27,16h-2v2h-1c-1.1,0-2,.9-2,2v2c0,1.1.9,2,2,2h4v2h-6v2h3v2h2v-2h1c1.1,0,2-.9,2-2v-2c0-1.1-.9-2-2-2h-4v-2h6v-2h-3v-2ZM28,8h-6v-4c0-1.1-.9-2-2-2h-8c-1.1,0-2,.9-2,2v4h-6c-1.1,0-2,.9-2,2v14c0,1.1.9,2,2,2h15v-2H4v-14h24v4h2v-4c0-1.1-.9-2-2-2ZM20,8h-8v-4h8v4Z"/>
  <rect id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;" class="cls-1"/>
</svg>`,
  sustainability: `<svg width="22" height="22" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <style>
      .cls-1 {
        fill: none;
      }
    </style>
  </defs>
  <path d="m21.5708,27.7495c-1.7468.8296-3.6211,1.2505-5.5708,1.2505-7.1682,0-13-5.832-13-13,0-3.0752,1.0571-5.979,3-8.3076v2.3076h2v-6H2v2h2.8416c-2.4753,2.7539-3.8416,6.2622-3.8416,10,0,8.271,6.729,15,15,15,2.249,0,4.4119-.4858,6.4292-1.4438l-.8584-1.8066Z"/>
  <path d="m21,9c-3.1602,0-5.7515,2.457-5.9778,5.5605-1.0654-.9658-2.4739-1.5605-4.0222-1.5605h-4v4c0,3.3086,2.6917,6,6,6h2v4h2v-8.0005l2,.0005c3.3083,0,6-2.6914,6-6v-4h-4Zm-8,12c-2.2056,0-4-1.7944-4-4v-2h2c2.2056,0,4,1.7944,4,4v.5859l-2.293-2.293-1.4141,1.4141,2.293,2.293h-.5859Zm10-8c0,2.2056-1.7944,4-4,4h-.5859l2.293-2.293-1.4141-1.4141-2.293,2.293v-.5859c0-2.2056,1.7944-4,4-4h2v2Z"/>
  <path d="m31,16c0-8.271-6.729-15-15-15-2.249,0-4.4119.4858-6.4292,1.4438l.8584,1.8066c1.7468-.8296,3.6211-1.2505,5.5708-1.2505,7.1682,0,13,5.832,13,13,0,3.0752-1.0571,5.979-3,8.3076v-2.3076h-2v6h6v-2h-2.8416c2.4753-2.7539,3.8416-6.2622,3.8416-10Z"/>
  <g id="_Transparent_Rectangle_" data-name="&amp;lt;Transparent Rectangle&amp;gt;">
    <rect class="cls-1"/>
  </g>
</svg>`,
  events: `<!-- Generator: Adobe Illustrator 26.3.1, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<svg width="22" height="22" fill="currentColor" aria-hidden="true" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px"
	 viewBox="0 0 32 32" style="enable-background:new 0 0 32 32;" xml:space="preserve">
<style type="text/css">
	.st0{fill:none;}
</style>
<path d="M26,19c-0.7,0-1.4,0.3-1.9,0.7l-4.3-2.6c0.1-0.4,0.2-0.7,0.2-1.1c0-0.4-0.1-0.8-0.2-1.1l4.3-2.6c0.5,0.4,1.2,0.7,1.9,0.7
	c1.7,0,3-1.3,3-3s-1.3-3-3-3s-3,1.3-3,3c0,0.2,0,0.4,0.1,0.6l-4.3,2.6C18.1,12.4,17.1,12,16,12c-0.6,0-1.1,0.1-1.6,0.4l-3.8-4.8
	C10.8,7.1,11,6.6,11,6c0-1.7-1.3-3-3-3S5,4.3,5,6s1.3,3,3,3c0.3,0,0.7-0.1,1-0.2l3.8,4.8c-0.3,0.4-0.5,0.9-0.7,1.4H7.8
	c-0.4-1.2-1.5-2-2.8-2c-1.7,0-3,1.3-3,3s1.3,3,3,3c1.3,0,2.4-0.8,2.8-2h4.3c0.1,0.5,0.4,1,0.7,1.4L9,23.2C8.7,23.1,8.3,23,8,23
	c-1.7,0-3,1.3-3,3s1.3,3,3,3s3-1.3,3-3c0-0.6-0.2-1.1-0.5-1.6l3.8-4.8c0.5,0.2,1.1,0.4,1.6,0.4c1.1,0,2.1-0.4,2.8-1.2l4.3,2.6
	c0,0.2-0.1,0.4-0.1,0.6c0,1.7,1.3,3,3,3s3-1.3,3-3S27.7,19,26,19z M26,9c0.6,0,1,0.4,1,1s-0.4,1-1,1s-1-0.4-1-1S25.4,9,26,9z M7,6
	c0-0.6,0.4-1,1-1s1,0.4,1,1S8.6,7,8,7S7,6.6,7,6z M5,17c-0.6,0-1-0.4-1-1c0-0.6,0.4-1,1-1c0.6,0,1,0.4,1,1C6,16.6,5.6,17,5,17z
	 M8,27c-0.6,0-1-0.4-1-1s0.4-1,1-1s1,0.4,1,1S8.6,27,8,27z M16,18c-1.1,0-2-0.9-2-2s0.9-2,2-2s2,0.9,2,2S17.1,18,16,18z M26,23
	c-0.6,0-1-0.4-1-1s0.4-1,1-1s1,0.4,1,1S26.6,23,26,23z"/>
<rect id="_x3C_Transparent_Rectangle_x3E__232_" y="0" class="st0"/>
</svg>`,
  internet: `<!-- Generator: Adobe Illustrator 26.3.1, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<svg width="22" height="22" fill="currentColor" aria-hidden="true" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px"
	 viewBox="0 0 32 32" style="enable-background:new 0 0 32 32;" xml:space="preserve">
<style type="text/css">
	.st0{fill:none;}
</style>
<path d="M27,22c-0.7,0-1.4,0.3-1.9,0.7l-5.2-3.1c0-0.2,0.1-0.4,0.1-0.6s0-0.4-0.1-0.6l5.2-3.1c0.5,0.4,1.2,0.7,1.9,0.7
	c1.7,0,3-1.3,3-3s-1.3-3-3-3s-3,1.3-3,3c0,0.2,0,0.4,0.1,0.6l-5.2,3.1C18.4,16.3,17.7,16,17,16c-1.7,0-3,1.3-3,3s1.3,3,3,3
	c0.7,0,1.4-0.3,1.9-0.7l5.2,3.1c0,0.2-0.1,0.4-0.1,0.6c0,1.7,1.3,3,3,3s3-1.3,3-3S28.7,22,27,22z M27,12c0.6,0,1,0.4,1,1s-0.4,1-1,1
	s-1-0.4-1-1S26.4,12,27,12z M17,20c-0.6,0-1-0.4-1-1s0.4-1,1-1s1,0.4,1,1S17.6,20,17,20z M27,26c-0.6,0-1-0.4-1-1s0.4-1,1-1
	s1,0.4,1,1S27.6,26,27,26z"/>
<path d="M19,25H8.5c-3,0-5.5-2.5-5.5-5.5c0-2.7,1.9-4.9,4.5-5.4l1.3-0.2l0.3-1.3C9.9,8.7,13.2,6,17,6c0.5,0,1,0,1.5,0.1
	c1.6,0.3,3,1.1,4.2,2.2l1.4-1.4c-1.4-1.4-3.2-2.4-5.2-2.7C18.3,4.1,17.6,4,17,4c-4.7,0-8.9,3.3-9.8,8.1C3.6,12.8,1,15.9,1,19.5
	C1,23.6,4.3,27,8.5,27H19V25z"/>
<rect id="_x3C_Transparent_Rectangle_x3E__232_" y="0" class="st0"/>
</svg>`
};

export const VENDORED_APP_ICONS = {
  'ibm-paver': 'icons/apps/ibm-paver.svg',
  'watsonx-ai': 'icons/apps/watsonx-ai.svg',
  'watsonx-orchestrate': 'icons/apps/watsonx-orchestrate.svg',
  'ibm-quantum': 'icons/apps/ibm-quantum.svg',
  openshift: 'icons/apps/openshift.svg',
  'code-engine': 'icons/apps/code-engine.svg',
  infrastructure: 'icons/apps/infrastructure.svg',
  observability: 'icons/apps/observability.svg',
  'security-compliance': 'icons/apps/security-compliance.svg',
  cloudability: 'icons/apps/cloudability.svg',
  schematics: 'icons/apps/schematics.svg',
  'power-vs': 'icons/apps/power-vs.svg',
  'watsonx-governance': 'icons/apps/watsonx-governance.svg',
  'watsonx-data': 'icons/apps/watsonx-data.svg',
  'watsonx-code-assistant': 'icons/apps/watsonx-code-assistant.svg',
  satellite: 'icons/apps/satellite.svg',
  'container-registry': 'icons/apps/container-registry.svg',
  vmware: 'icons/apps/vmware.svg',
  'devops-toolchains': 'icons/apps/devops-toolchains.svg',
  'object-storage': 'icons/apps/object-storage.svg',
  'secrets-manager': 'icons/apps/secrets-manager.svg',
  'app-id': 'icons/apps/app-id.svg',
  'hashicorp-cloud': 'icons/apps/hashicorp-cloud.svg',
  'partner-center': 'icons/apps/partner-center.svg',
  kubernetes: 'icons/apps/kubernetes.svg',
  'classic-infrastructure': 'icons/apps/classic-infrastructure.svg',
  storage: 'icons/apps/storage.svg',
  interconnectivity: 'icons/apps/interconnectivity.svg',
  'ibm-projects': 'icons/apps/ibm-projects.svg',
  automation: 'icons/apps/automation.svg',
  sap: 'icons/apps/sap.svg',
  'financial-services': 'icons/apps/financial-services.svg',
  sustainability: 'icons/apps/sustainability.svg',
  'event-notifications': 'icons/apps/event-notifications.svg',
  'internet-services': 'icons/apps/internet-services.svg',
  'ibm-support': 'icons/apps/ibm-support.svg',
  'my-ibm': 'icons/apps/my-ibm.svg',
  'partner-plus': 'icons/apps/partner-plus.svg',
  'ibm-billing': 'icons/apps/ibm-billing.svg',
  'ibm-iam': 'icons/apps/ibm-iam.svg',
  'ibm-catalog-mgmt': 'icons/apps/ibm-catalog-mgmt.svg',
  'ibm-account': 'icons/apps/ibm-account.svg',
  'ibm-enterprise': 'icons/apps/ibm-enterprise.svg',
  'ibm-cbr': 'icons/apps/ibm-cbr.svg',
  'ibm-resource-list': 'icons/apps/ibm-resource-list.svg',
  'ibm-cloud-support': 'icons/apps/ibm-cloud-support.svg'
};

export function renderAppIconSvg(key) {
  return APP_ICONS[key] || APP_ICONS.paver;
}

// APP_ICONS keys that stand for a specific product or service. They stay for the built-in IBM Cloud tiles and for
// custom apps saved with one before, but the icon picker no longer offers them.
export const PRODUCT_ICON_KEYS = Object.freeze(['paver', 'watsonx', 'orchestrate', 'quantum', 'openshift', 'codeengine',
  'cloudability', 'schematics', 'power', 'satellite', 'registry', 'kubernetes', 'classic', 'transit', 'projects', 'sap', 'partner']);
// Default for a new custom app (generic, from the picker set).
export const DEFAULT_CUSTOM_ICON = 'c-application';

let pickerIconsPromise = null;
// The picker set (~110 generic Carbon icons) is loaded only when a picker opens or a custom app uses one.
export function loadPickerIcons() {
  pickerIconsPromise ||= import('./pickerIcons.js').then((m) => m.PICKER_ICONS);
  return pickerIconsPromise;
}

// ---- Team icon packs (iconPacks.js). Generic icons are named by a neutral name (a picker key without `c-`, or
// UI_NEUTRAL); the active pack draws the ones it maps and Carbon draws the rest. Only the active pack loads.
let activePack = { id: DEFAULT_ICON_PACK, attrs: '', icons: null };
let packRequest = { id: DEFAULT_ICON_PACK, promise: Promise.resolve() };
const assetQuery = (() => { try { return new URL(import.meta.url).search; } catch { return ''; } })();
const packLoaders = {
  lucide: () => import(`./iconPacks/lucide.js${assetQuery}`),
  phosphor: () => import(`./iconPacks/phosphor.js${assetQuery}`),
  tabler: () => import(`./iconPacks/tabler.js${assetQuery}`)
};

export function activeIconPack() {
  return activePack.id;
}

/** The active pack's glyphs ({ attrs, icons }) for renderers that draw their own SVG, or null for Carbon. */
export function activeIconPackGlyphs() {
  return activePack.icons ? { attrs: activePack.attrs, icons: activePack.icons } : null;
}

/** The pack's SVG for a neutral name at the given size, or '' when the active pack doesn't map it. */
export function packIconSvg(neutral, size = 22, extra = '') {
  const inner = activePack.icons?.[neutral];
  if (!inner) return '';
  return `<svg width="${size}" height="${size}" aria-hidden="true" focusable="false"${extra} data-icon="${neutral}" data-icon-pack="${activePack.id}" xmlns="http://www.w3.org/2000/svg" ${activePack.attrs}>${inner}</svg>`;
}

function uiIcon(key) {
  const carbon = CARBON_UI_ICONS[key];
  const neutral = UI_NEUTRAL[key];
  if (!neutral) return carbon;
  const size = Number(/<svg[^>]*?\swidth="(\d+)"/.exec(carbon)?.[1]) || 16;
  return packIconSvg(neutral, size, ` data-ui-icon="${key}"`) || carbon.replace('<svg ', `<svg data-ui-icon="${key}" `);
}

/** UI icons by key; those in UI_NEUTRAL follow the team's icon pack (read them at render time). */
export const UI_ICONS = Object.fromEntries(Object.keys(CARBON_UI_ICONS).map((k) => [k, null]));
for (const k of Object.keys(UI_ICONS)) Object.defineProperty(UI_ICONS, k, { enumerable: true, get: () => uiIcon(k) });
Object.freeze(UI_ICONS);

export function pickerIconSvg(entry) {
  return packIconSvg(entry.key.slice(2), 22)
    || `<svg width="22" height="22" fill="currentColor" aria-hidden="true" focusable="false" data-icon="${entry.key.slice(2)}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${entry.body}</svg>`;
}

/**
 * Switch the team's icon pack. Loads that pack only (Carbon needs nothing), then re-skins every generic icon on the
 * page in place: custom apps, the picker and UI icons, with no re-picking. Resolves once the pack is drawn.
 */
export function setIconPack(id, root = globalThis.document) {
  const next = normalizeIconPack(id);
  if (next === packRequest.id) return packRequest.promise;
  const load = next === DEFAULT_ICON_PACK ? Promise.resolve(null) : packLoaders[next]();
  const promise = load.then((mod) => {
    if (packRequest.id !== next) return;
    activePack = mod ? { id: next, attrs: mod.PACK.attrs, icons: mod.ICONS } : { id: DEFAULT_ICON_PACK, attrs: '', icons: null };
    if (root?.documentElement) root.documentElement.dataset.iconPack = activePack.id;
    return reskinIcons(root);
  }).catch(() => {
    // A pack that fails to load leaves Carbon in place.
    if (packRequest.id === next) packRequest = { id: activePack.id, promise: Promise.resolve() };
  });
  packRequest = { id: next, promise };
  return promise;
}

/** Redraw generic icons under `root` in the active pack: [data-app-icon] holders and inline UI/picker SVGs. */
export async function reskinIcons(scope = globalThis.document) {
  const root = scope?.querySelectorAll ? scope : scope?.documentElement;
  if (!root?.querySelectorAll) return;
  const holders = [...root.querySelectorAll('[data-app-icon]')];
  const uiSvgs = [...root.querySelectorAll('svg[data-ui-icon]')];
  const pickSvgs = [...root.querySelectorAll('svg[data-icon]')].filter((s) => !s.hasAttribute('data-ui-icon') && !s.closest?.('[data-app-icon]'));
  const list = holders.length || pickSvgs.length ? await loadPickerIcons().catch(() => []) : [];
  const byNeutral = new Map(list.map((i) => [i.key.slice(2), i]));
  for (const h of holders) {
    const entry = byNeutral.get(h.getAttribute('data-app-icon'));
    if (entry) h.innerHTML = pickerIconSvg(entry);
  }
  const swap = (svg, html) => {
    if (!html || !svg.replaceWith) return;
    const tpl = globalThis.document.createElement('template');
    tpl.innerHTML = html;
    const fresh = tpl.content?.firstElementChild;
    if (fresh) svg.replaceWith(fresh);
  };
  for (const svg of uiSvgs) swap(svg, CARBON_UI_ICONS[svg.getAttribute('data-ui-icon')] ? uiIcon(svg.getAttribute('data-ui-icon')) : '');
  for (const svg of pickSvgs) {
    const entry = byNeutral.get(svg.getAttribute('data-icon'));
    if (entry) swap(svg, pickerIconSvg(entry));
  }
}

// Color for each vendored app icon (IBM Design Language palette). The glyphs are Carbon icons, drawn as masks
// so they take this color; no product logos are used.
const APP_ICON_COLORS = {
  'ibm-paver': '#8a3ffc', 'watsonx-ai': '#8a3ffc', 'watsonx-orchestrate': '#6929c4', 'watsonx-governance': '#a56eff',
  'watsonx-data': '#7d3ac1', 'watsonx-code-assistant': '#8a3ffc', 'ibm-quantum': '#d02670', openshift: '#da1e28',
  'code-engine': '#0f62fe', infrastructure: '#0043ce', observability: '#009d9a', 'security-compliance': '#9f1853',
  cloudability: '#198038', schematics: '#1192e8', 'power-vs': '#0043ce', satellite: '#0072c3',
  'container-registry': '#005d5d', vmware: '#24a148', 'devops-toolchains': '#1192e8', 'object-storage': '#009d9a',
  'secrets-manager': '#d02670', 'app-id': '#0f62fe', 'hashicorp-cloud': '#393939', 'partner-center': '#4589ff',
  kubernetes: '#0f62fe', 'classic-infrastructure': '#525252', storage: '#007d79', interconnectivity: '#0072c3',
  'ibm-projects': '#0f62fe', automation: '#8a3ffc', sap: '#0043ce', 'financial-services': '#198038',
  sustainability: '#24a148', 'event-notifications': '#ba4e00', 'internet-services': '#0072c3',
  'ibm-support': '#0f62fe', 'my-ibm': '#0043ce', 'partner-plus': '#8a3ffc',
  'ibm-billing': '#198038', 'ibm-iam': '#0f62fe', 'ibm-catalog-mgmt': '#6929c4', 'ibm-account': '#0043ce',
  'ibm-enterprise': '#0072c3', 'ibm-cbr': '#9f1853', 'ibm-resource-list': '#005d5d', 'ibm-cloud-support': '#0f62fe'
};
export function createAppIconElement(appItem) {
  // An icon stored by a link preview (served from this origin); the Carbon icon if it fails to load.
  if (/^[a-f0-9]{32}$/.test(String(appItem?.iconId || ''))) {
    const img = document.createElement('img');
    img.className = 'tc-app-icon-img';
    img.src = `/app-icons/${appItem.iconId}`;
    img.alt = '';
    img.width = 32;
    img.height = 32;
    img.loading = 'lazy';
    img.addEventListener('error', () => img.replaceWith(createAppIconElement({ ...appItem, iconId: '' })));
    return img;
  }
  const vendoredPath = appItem?.id ? VENDORED_APP_ICONS[appItem.id] : null;
  if (vendoredPath) {
    const span = document.createElement('span');
    span.className = 'tc-app-icon-mask';
    span.style.setProperty('--icon-url', `url("${vendoredPath}")`);
    span.style.setProperty('--icon-color', APP_ICON_COLORS[appItem.id] || 'var(--tc-accent-blue)');
    return span;
  }
  const span = document.createElement('span');
  span.className = 'tc-app-fallback-svg';
  const key = String(appItem?.icon || '');
  if (!APP_ICONS[key] && key.startsWith('c-')) {
    span.setAttribute('data-app-icon', key.slice(2));
    loadPickerIcons().then((list) => {
      const entry = list.find((i) => i.key === key);
      span.innerHTML = entry ? pickerIconSvg(entry) : renderAppIconSvg(key);
    }).catch(() => { span.innerHTML = renderAppIconSvg(key); });
    return span;
  }
  span.innerHTML = renderAppIconSvg(key);
  return span;
}
