{
	"translatorID": "f663d7ee-e123-4db6-9b73-c8f611e57cb1",
	"label": "FreelyGiven",
	"creator": "Dandelion Good",
	"target": "",
	"minVersion": "7.0",
	"maxVersion": "",
	"priority": 200,
	"inRepository": false,
	"translatorType": 8,
	"lastUpdated": "2026-11-28 09:50:30"
}

/*
	***** BEGIN LICENSE BLOCK *****

	Copyright © 2026 Dandelion Good

	This file is part of Zotero.

	Zotero is free software: you can redistribute it and/or modify
	it under the terms of the GNU Affero General Public License as published by
	the Free Software Foundation, either version 3 of the License, or
	(at your option) any later version.

	Zotero is distributed in the hope that it will be useful,
	but WITHOUT ANY WARRANTY; without even the implied warranty of
	MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
	GNU Affero General Public License for more details.

	You should have received a copy of the GNU Affero General Public License
	along with Zotero. If not, see <http://www.gnu.org/licenses/>.

	***** END LICENSE BLOCK *****
*/
const bookDataUrl = 'https://raw.githubusercontent.com/Freely-Given-org/BibleBooksCodes/main/derivedFormats/BibleBooksCodes_Tables.json';
const pubDataUrl = 'https://raw.githubusercontent.com/Freely-Given-org/BiblePublicationsDetails/main/derivedFiles/BiblePublicationsDetails_Tables.json';
let bookData;
let pubData;

const defaultTranslation = 'NRSVUE';


async function getBookData() {
	if (!bookData) {
		bookData = await requestJSON(bookDataUrl);
		const englishNames = bookData.EnglishNameDict;
		const splitEnglishNames = {};
		for (const [combinedKey, value] of Object.entries(englishNames)) {
			const keys = combinedKey.trim().split(/\s*\/\s*/);
			for (const singleKey of keys) {
				if (singleKey) {
					splitEnglishNames[singleKey] = value;
				}
			}
		}
		bookData.EnglishNameDict = splitEnglishNames;
	}
	return bookData;
}


async function getPubData() {
	if (!pubData) {
		pubData = await requestJSON(pubDataUrl);
	}
	Zotero.debug(`in getBibleData: ${Object.keys(pubData)})`);
	return pubData;
}

let cachedWorkingPort = null;

const volumeMap = {
	first: 1,
	second: 2,
	third: 3,
	fourth: 4,
	1: 1,
	2: 2,
	3: 3,
	4: 4,
	I: 1,
	II: 2,
	III: 3,
	IV: 4
};


const CANDIDATE_PORTS = [23119, 23120, 23121];
async function findZoteroLocalAPIPort() {
	if (cachedWorkingPort) {
		return cachedWorkingPort;
	}

	const customPort = Zotero.getHiddenPref && Zotero.getHiddenPref("myTranslator.port");
	const portsToCheck = customPort
		? [Number(customPort), ...CANDIDATE_PORTS.filter(p => p !== Number(customPort))]
		: CANDIDATE_PORTS;

	for (const port of portsToCheck) {
		try {
			// Check for anything listening on this port
			const ping = await requestText(`http://127.0.0.1:${port}/connector/ping`);
			if (!ping || !ping.includes("Zotero is running")) {
				continue;
			}

			// Check for web api running on port
			await requestJSON(`http://127.0.0.1:${port}/api/users/0/items?limit=1`, {
				headers: { "Zotero-API-Version": "3" }
			});

			cachedWorkingPort = port;
			return port;
		}
		catch (e) {
			Z.debug(`Port ${port} check failed: ${e.message}`);
		}
	}

	return null;
}

async function resolveTranslation(translation) {
	await getPubData();
	return pubData[0][pubData[2][translation]].referenceAbbreviation;
}

async function resolveTranslationToUse(defaultTx = defaultTranslation) {
	// Check zotero hidden settings
	if (Zotero.getHiddenPref) {
		const selectedTranslation = Zotero.getHiddenPref("FreelyGiven.translations.use");
		if (typeof selectedTranslation === "string" && selectedTranslation.trim() !== "") {
			let resolved = await resolveTranslation(selectedTranslation.trim());
			return resolved;
		}
	}
	// ToDo: This is not yet working
	/* Zotero.debug('checking for latest item');
	// Otherwise, check the latest item saved by the web translator via Local API
	const latestItem = await getLatestItemFromLocalAPI();
	if (latestItem && typeof latestItem.extra === "string") {
		Zotero.debug(`got a latest item: ${latestItem}`);
		const match = latestItem.extra.match(/^translation-code:\s*(.+)$/m);
		const extractedCode = match ? match.at(1) : null;
		if (extractedCode && extractedCode.trim() !== "") {
			let resolved = resolveTranslation(extractedCode.trim());
			Zotero.debug(`resolved Translation to ${resolved} with latest saved`);
			return resolved;
		}
	}
	*/

	Zotero.debug(`using fallback default ${defaultTx}`);

	// Final fallback if neither is set
	return defaultTx;
}

async function getLatestItemFromLocalAPI() {
	let port = await findZoteroLocalAPIPort();
	if (!port) {
		//return null;
		port = CANDIDATE_PORTS[0];
	}

	const endpoint = `http://127.0.0.1:${port}/api/users/0/items`
		+ "?tag=my-translator-source"
		+ "&sort=dateAdded"
		+ "&direction=desc"
		+ "&limit=1";

	try {
		const items = await requestJSON(endpoint, {
			headers: { "Zotero-API-Version": "3" }
		});

		const firstItem = Array.isArray(items) ? items.at(0) : null;
		if (firstItem && firstItem.data) {
			return firstItem.data;
		}
	}
	catch (e) {
		Z.debug("Failed to fetch latest item from Local API: " + e.message);
	}

	return null;
}

const passageRe = /^(?:(?<vol>[1-3]|I{1,3}|[Ff]irst|[Ss]econd|[Tt]hird)(?<vol_space>\s+))?(?<book>[a-zA-Z]+)(?:\s+(?<sCh>\d+)(?:\s*:\s*(?<sV>\d+))?(?:\s*[–-]\s*(?:(?:(?<eCh>\d+):)?(?<eV>\d+))?)?)?$/;
async function detectPassage(passageMaybe) {
	Zotero.debug(`checking passage ${passageMaybe}`);

	let match = passageMaybe.trim().match(passageRe);
	if (!match) return null;
	await getBookData();
	let resolvedVol = null;
	let mVol = match?.groups?.vol?.toLowerCase() ?? null;
	if (mVol) resolvedVol = volumeMap[mVol];
	let lookupKey = `${resolvedVol ?? ""}${match.groups.vol_space ? ' ' : ''}${match.groups.book?.toUpperCase()}`;
	Zotero.debug(`abbrev lookup: ${lookupKey}`);
	let bookAbbrev = bookData.allAbbreviationsDict[lookupKey] ?? bookData.EnglishNameDict[lookupKey]?.[1];
	Zotero.debug(`got book: ${bookAbbrev}`);
	return {
		book: bookAbbrev,
		startChapter: match.groups.sCh,
		startVerse: match.groups.sV,
		endChapter: match.groups.eCh || match.groups.sCh,
		endVerse: match.groups.eCh || match.groups.sV ? match.groups.eV ?? match.groups.sV : match.groups.sV
	};
}


async function renderPassage(passage, bookToName = false, urlEncode = false) {
	let start = `${passage.startChapter}${passage.startVerse ? `${urlEncode ? "%3A" : ":"}${passage.startVerse}` : ""}`;
	let finish = `${passage.endChapter ? `${passage.endChapter}` : ''}${passage.endVerse ? `${urlEncode ? "%3A" : ":"}${passage.endVerse}` : ""}`;
	Zotero.debug(`urlEncode: ${urlEncode}, start: ${start}, finish: ${finish}`);
	let bd = await getBookData();
	Zotero.debug('got book data');
	let bookAbbrev = bd.allAbbreviationsDict[passage.book];
	Zotero.debug(`looking up ${bookAbbrev}`);
	let renderedBook = bookToName ? bd.referenceAbbreviationDict[bookAbbrev].bookNameEnglishGuide.split("/")[0].trim() : passage.book;
	Zotero.debug(`rendered book: ${renderedBook}`);
	let rendered = `${renderedBook} ${start}${finish && finish != start ? `-${finish}` : ""}`;
	Zotero.debug(`rendered result: '${rendered}'`);
	return rendered;
}

async function doSearch(item) {
	Zotero.debug(`starting doSearch for ${item}`);
	let passage = await detectPassage(item.passage);
	let translation = await resolveTranslationToUse();
	let urlPassage = await renderPassage(passage, false, true);
	let passageURL = `https://www.biblegateway.com/passage/?search=${urlPassage}%20&version=${translation}`;
	Zotero.debug(`about to scrape for ${passageURL}`);


	let doc = await requestDocument(passageURL);
	Zotero.debug(`doc is ${doc}`);

	let translator = Zotero.loadTranslator('web');
	// BibleGateway translator ID
	translator.setTranslator('eca3c08a-252b-4030-9df2-d25026e1e69d');
	translator.setDocument(doc);
	const title = await renderPassage(passage);

	translator.setHandler('itemDone', (_, newItem) => {
		Zotero.debug(`====== IN ITEM DONE (${title}) ==========`);
		Zotero.debug('Attachments: ' + JSON.stringify(newItem.attachments));
		newItem.title = title;
		newItem.complete();
	});

	translator.setHandler('error', (err) => {
		Zotero.debug('Child translator error: ' + err);
	});

	const trans = await translator.getTranslatorObject();
	Zotero.debug(`detecting: ${passageURL}`);
	let detected = trans.detectWeb(doc, passageURL);
	Zotero.debug(`detected: ${detected}`);
	await trans.doWeb(doc, passageURL);

	Zotero.debug(`scrape finished`);
}

async function detectSearch(item) {
	Zotero.debug(`in detectSearch ${item.passage}`);
	let passageRes = await detectPassage(item.passage, true);
	Zotero.debug(`got passage: ${passageRes}`);
	return Boolean(passageRes);
}


// Todo Handle case of .e.g Genesis 49:10-Exodus 1:12:
// data on page/osises says it displays chapters across the books but it does not

/** BEGIN TEST CASES **/
var testCases = [
	{
		"type": "search",
		"input": {
			"passage": "Rev 1:14"
		},
		"items": [
			{
				"itemType": "bookSection",
				"title": "REV 1:14 NRSVUE",
				"creators": [],
				"abstractNote": "His head and his hair were white as white wool, white as snow; his eyes were like a flame of fire;",
				"bookTitle": "The Bible, New Revised Standard Version Updated Edition",
				"extra": "translation-code: NRSVUE",
				"language": "en",
				"libraryCatalog": "BibleGateway",
				"shortTitle": "REV 1",
				"attachments": [
					{
						"title": "Passage",
						"mimeType": "text/html"
					}
				],
				"tags": [],
				"notes": [
					{
						"note": "<h3>Chapter Overview</h3><p>Title: Rev 1</p><p>&lt;p&gt;&lt;a class=&quot;bibleref&quot; data-bibleref=&quot;Rev.1&quot; href=&quot;/passage/?search=Rev 1&quot;&gt;Revelation 1&lt;/a&gt; opens the book with a prologue, a letter-style greeting, and John&apos;s vision of Jesus among the seven churches. &lt;sup&gt;&lt;a data-resourceref=&quot;niv-study-bible/introduction-to-revelation&quot; data-preview=&quot;Introduction (1:1–8) A. Prologue (1:1–3) B. Greetings and Doxology (1:4–8) II. Jesus Among the Seven Churches (1:9–20) III.&quot;&gt;1&lt;/a&gt;&lt;/sup&gt; John writes from exile on Patmos, likely a Roman penal colony, for his work as a Christian missionary. &lt;sup&gt;&lt;a data-resourceref=&quot;niv-study-bible/introduction-to-revelation&quot; data-preview=&quot;John has been exiled to the island of Patmos (possibly the site of a Roman penal colony) for his activities as a Christian missionary (1:9).&quot;&gt;2&lt;/a&gt;&lt;/sup&gt; This opening vision of Christ lays the groundwork for the messages to the churches in &lt;a class=&quot;bibleref&quot; data-bibleref=&quot;Rev.2-Rev.3&quot; href=&quot;/passage/?search=Rev 2-Rev 3&quot;&gt;chapters 2–3&lt;/a&gt;. &lt;sup&gt;&lt;a data-resourceref=&quot;niv-biblical-theology/introduction-to-revelation&quot; data-preview=&quot;John’s opening vision of Christ (1:9–20) is foundational for the messages to the churches (chs. 2–3).&quot;&gt;3&lt;/a&gt;&lt;/sup&gt;&lt;/p&gt;&lt;p&gt;Theologically, the chapter presents Jesus with titles that belong to God. When Jesus calls himself &amp;quot;the First and the Last,&amp;quot; he uses the title that identifies deity, affirming his own divine nature. &lt;sup&gt;&lt;a data-resourceref=&quot;niv-cultural-backgrounds/rev-1-17&quot; data-preview=&quot;I am the First and the Last. This is precisely the title that identifies deity in the same context (cf. v. 8; Isa 41:4; 44:6; 48:12); Jesus opens his revelation to John by affirming his deity.&quot;&gt;4&lt;/a&gt;&lt;/sup&gt; He is also the &amp;quot;firstborn from the dead,&amp;quot; a comfort for Christians who might soon face death for his name. &lt;sup&gt;&lt;a data-resourceref=&quot;niv-application-bible/com66001005&quot; data-preview=&quot;Jesus is also here the “firstborn from the dead,” relevant for Christians who might soon face death for his name.&quot;&gt;5&lt;/a&gt;&lt;/sup&gt;&lt;/p&gt;&lt;p&gt;For application, Jesus appears among the lampstands, which represent the seven churches, suggesting his presence with his people. &lt;sup&gt;&lt;a data-resourceref=&quot;niv-application-bible/com66001011&quot; data-preview=&quot;Jesus appears among the lampstands (vv. 12–13). These represent the seven churches (v. 20), suggesting Jesus’ presence with his church.&quot;&gt;6&lt;/a&gt;&lt;/sup&gt; Above all, God is still in control and will conclude history the way he promised. &lt;sup&gt;&lt;a data-resourceref=&quot;niv-application-bible/appcom66001003&quot; data-preview=&quot;Application ✜ 1:1–3 God is still in control and will conclude history the way he promised.&quot;&gt;7&lt;/a&gt;&lt;/sup&gt; Because all history is in God&apos;s hands, his people need not fear. &lt;sup&gt;&lt;a data-resourceref=&quot;niv-application-bible/com66001007&quot; data-preview=&quot;Finally, John confirms all history is in God’s hands (v. 8); thus, his people need not fear.&quot;&gt;8&lt;/a&gt;&lt;/sup&gt;&lt;/p&gt;</p>"
					}
				],
				"seeAlso": []
			}
		]
	},
	{
		"type": "search",
		"input": {
			"passage": "Isaiah 45:5–7"
		},
		"items": [
			{
				"itemType": "bookSection",
				"title": "Isaiah 45:5–7 NRSVUE",
				"creators": [],
				"bookTitle": "The Bible, New Revised Standard Version Updated Edition",
				"extra": "translation-code: NRSVUE",
				"language": "en",
				"libraryCatalog": "BibleGateway",
				"shortTitle": "ISA 45:5–7",
				"attachments": [
					{
						"title": "Passage",
						"mimeType": "text/html"
					}
				]
			}
		]
	},
	{
		"type": "search",
		"input": {
			"passage": "ISA 45:5–7"
		},
		"items": [
			{
				"itemType": "bookSection",
				"title": "Isaiah 45:5–7 NRSVUE",
				"creators": [],
				"bookTitle": "The Bible, New Revised Standard Version Updated Edition",
				"extra": "translation-code: NRSVUE",
				"language": "en",
				"libraryCatalog": "BibleGateway",
				"shortTitle": "ISA 45:5–7",
				"attachments": [
					{
						"title": "Passage",
						"mimeType": "text/html"
					}
				]
			}
		]
	}
]
/** END TEST CASES **/
