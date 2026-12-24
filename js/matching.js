// Matches a Spotify song to the best YouTube result.
// This is a JavaScript port of the matching code in spotDL (spotdl/utils/matching.py and
// spotdl/providers/audio/base.py, MIT licence): same checks, same weights, same thresholds.

const FORBIDDEN_WORDS = [
    "bassboosted", "remix", "remastered", "remaster", "reverb", "bassboost", "live", "acoustic",
    "8daudio", "concert", "acapella", "slowed", "instrumental", "cover", "karaoke"
];
const ARTIST_JOIN_WORDS = ["feat", "ft", "featuring", "with", "mit", "x", "and", "und", "vs"];

/* ---------- string helpers ---------- */

export function slugify(text) {
    return String(text ?? "")
        .normalize("NFKD").replace(/\p{M}+/gu, "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, "-")
        .replace(/^-+|-+$/g, "");
}

// Same idea as rapidfuzz's fuzz.ratio: 100 * (1 - indel distance / total length). Works on strings or arrays.
export function ratio(a, b) {
    if (a == null || b == null) return 0;
    const x = Array.isArray(a) ? a : [...a];
    const y = Array.isArray(b) ? b : [...b];
    const total = x.length + y.length;
    if (total === 0) return 100;
    let previous = new Array(y.length + 1).fill(0);
    for (let i = 1; i <= x.length; i++) {
        const current = new Array(y.length + 1).fill(0);
        for (let j = 1; j <= y.length; j++) {
            current[j] = x[i - 1] === y[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
        }
        previous = current;
    }
    return (2 * previous[y.length] / total) * 100;
}

const containsWords = (slugWords, slugString) => !!slugWords && `-${slugString}-`.includes(`-${slugWords}-`);
const replaceFirst = (text, find, withText) => text.replace(find, () => withText);
const stableSortBy = (list, key, descending) =>
    list.map((value, index) => ({ value, index, k: key(value) }))
        .sort((p, q) => (descending ? q.k - p.k : p.k - q.k) || p.index - q.index)
        .map((entry) => entry.value);

export function createSongTitle(name, artists) {
    return artists.length >= 1 ? `${artists.join(", ")} - ${name}` : name;
}

function basedSort(strings, basedOn) {
    const sortedStrings = [...strings].sort();
    const sortedBase = [...basedOn].sort();
    const position = new Map(sortedBase.map((value, index) => [value, index]));
    const ordered = stableSortBy(sortedStrings, (s) => (position.has(s) ? position.get(s) : -1), true);
    return [ordered, sortedBase.reverse()];
}

function fillString(strings, mainString, stringToCheck) {
    let result = mainString;
    let testString = result.replaceAll("-", "");
    const simpleTest = stringToCheck.replaceAll("-", "");
    for (const text of strings) {
        const slug = slugify(text).replaceAll("-", "");
        if (slug && simpleTest.includes(slug) && !testString.includes(slug)) {
            result += `-${slug}`;
            testString += slug;
        }
    }
    return result;
}

function createCleanString(words, text, sort = false, joinWith = "-") {
    const base = slugify(text).replaceAll("-", "");
    const final = [];
    for (const word of words) {
        const slug = slugify(word).replaceAll("-", "");
        if (base.includes(slug)) continue;
        final.push(slug);
    }
    if (sort) final.sort();
    return final.join(joinWith);
}

function createMatchStrings(song, result) {
    const slugSongName = slugify(song.name);
    const slugSongTitle = slugify(createSongTitle(song.name, song.artists));
    let test1 = slugify(result.name);
    let test2 = result.verified ? slugSongName : slugSongTitle;
    test1 = fillString(song.artists, test1, test2);
    test2 = fillString(song.artists, test2, test1);
    const [list1, list2] = basedSort(test1.split("-"), test2.split("-"));
    return [list1.join("-"), list2.join("-")];
}

/* ---------- artists ---------- */

function calcMainArtistMatch(song, result) {
    if (!result.artists?.length) return 0;
    const songArtists = song.artists.map(slugify);
    const resultArtists = result.artists.map(slugify);
    const [sortedSong, sortedResult] = basedSort(songArtists, resultArtists);
    const slugSongMain = slugify(song.artists[0]);
    const slugResultMain = sortedResult[0];

    if (song.artists.length > 1 && result.artists.length === 1) {
        let leftover = `-${slugResultMain}-`;
        for (const artist of [...sortedSong].sort((a, b) => b.length - a.length)) {
            if (artist) leftover = replaceFirst(leftover, `-${artist}-`, "-");
        }
        const leftoverWords = leftover.split("-").filter((w) => w && !ARTIST_JOIN_WORDS.includes(w));
        if (containsWords(slugSongMain, slugResultMain) && !leftoverWords.length) return 100;
        const spelling = ratio(slugSongMain.replaceAll("-", ""), slugResultMain.replaceAll("-", ""));
        return spelling >= 85 ? spelling : 0;
    }

    let match = ratio(slugSongMain, slugResultMain);
    if (match < 50 && songArtists.length > 1) {
        for (const a of songArtists.slice(0, 2)) {
            for (const b of sortedResult.slice(0, 2)) match = Math.max(match, ratio(a, b));
        }
    }
    return match;
}

function calcArtistsMatch(song, result) {
    if (song.artists.length === 1 || !result.artists?.length) return 0;

    if (result.artists.length === 1) {
        const slugResultArtist = slugify(result.artists[0]);
        const slugResultName = slugify(result.name);
        const slugSongName = slugify(song.name.split(/\s(?:[(\[]\s*(?:feat|ft|featuring|with)\b|(?:feat|ft|featuring)\b)/i)[0]);

        let slugTitleArtists;
        if (containsWords(slugSongName, slugResultName)) {
            slugTitleArtists = replaceFirst(`-${slugResultName}-`, `-${slugSongName}-`, "-");
        } else {
            const words = slugResultName.split("-");
            let joinIndex = words.findIndex((w) => ARTIST_JOIN_WORDS.includes(w));
            if (joinIndex === -1) joinIndex = words.length;
            slugTitleArtists = words.slice(joinIndex + 1).join("-");
        }

        const slugMain = slugify(song.artists[0]);
        const otherArtists = replaceFirst(`-${slugResultArtist}-`, `-${slugMain}-`, "-");
        const otherTitleArtists = replaceFirst(`-${slugTitleArtists}-`, `-${slugMain}-`, "-");

        let found = 0;
        for (const artist of song.artists.slice(1).map(slugify)) {
            if (containsWords(slugMain, artist)) {
                found += containsWords(artist, slugResultArtist) || containsWords(artist, slugTitleArtists) ? 1 : 0;
            } else {
                found += containsWords(artist, otherArtists) || containsWords(artist, otherTitleArtists) ? 1 : 0;
            }
        }
        return (found / (song.artists.length - 1)) * 100;
    }

    let [list1, list2] = basedSort(song.artists.map(slugify), result.artists.map(slugify));
    list1 = list1.slice(1);
    list2 = list2.slice(1);
    let total = 0;
    const length = Math.max(list1.length, list2.length);
    for (let i = 0; i < length; i++) total += ratio(list1[i], list2[i]);
    return total / list1.length;
}

function artistsMatchFixup1(song, result, score) {
    if (result.verified || score > 50) return score;
    const channelMatch = ratio(slugify(song.artists[0]), result.artists?.length ? slugify(result.artists.join(", ")) : "");
    score = Math.max(score, channelMatch);

    if (score <= 70) {
        const resultName = slugify(result.name).replaceAll("-", "");
        let hits = 0;
        for (const artist of song.artists) if (resultName.includes(slugify(artist).replaceAll("-", ""))) hits += 1;
        score = Math.max(score, (hits / song.artists.length) * 100);
    }
    if (score <= 70) {
        const words1 = song.artists.flatMap((artist) => slugify(artist).split("-"));
        const words2 = (result.artists || []).flatMap((artist) => slugify(artist).split("-"));
        score = Math.max(score, ratio(words1, words2));
    }
    return score;
}

function artistsMatchFixup2(song, result, score) {
    if (score > 70 || !result.verified) return score;
    const slugSongName = slugify(song.name);
    const slugResultName = slugify(result.name);
    const hasMainArtist = score / (song.artists.length > 1 ? 2 : 1) > 50;
    const [, matchString2] = createMatchStrings(song, result);

    for (const artist of song.artists.slice(hasMainArtist ? 1 : 0)) {
        if (matchString2.replaceAll("-", "").includes(slugify(artist).replaceAll("-", ""))) score += 5;
    }
    if (score <= 70) {
        const list1 = createCleanString(song.artists, slugSongName, true);
        const list2 = createCleanString(result.artists?.length ? result.artists : [result.author], slugResultName, true);
        score = Math.max(score, ratio(list1, list2));
    }
    return score;
}

function artistsMatchFixup3(song, result, score) {
    if (score > 70 || !result.artists?.length || result.artists.length > 1 || song.artists.length === 1) return score;
    const fixup = ratio(slugify(result.name), slugify(createSongTitle(song.name, [song.artists[0]])));
    if (fixup >= 80) score = (score + fixup) / 2;
    return Math.min(score, 100);
}

/* ---------- name, time, album ---------- */

function calcNameMatch(song, result) {
    const [matchString1, matchString2] = createMatchStrings(song, result);
    const [resultWords, songWords] = basedSort(slugify(result.name).split("-"), slugify(song.name).split("-"));
    let nameMatch = ratio(resultWords.join("-"), songWords.join("-"));
    if (nameMatch <= 75) nameMatch = Math.max(nameMatch, ratio(matchString1, matchString2));
    return nameMatch;
}

// When the length of the song or the result is unknown, the length cannot count for or against it.
function calcTimeMatch(song, result) {
    if (!song.duration || !result.duration) return 100;
    return Math.exp(-0.1 * Math.abs(song.duration - result.duration)) * 100;
}

function calcAlbumMatch(song, result) {
    if (!result.album || !song.album) return 0;
    return ratio(slugify(song.album), slugify(result.album));
}

function checkCommonWord(song, result) {
    const toCheck = slugify(result.name).replaceAll("-", "");
    return slugify(song.name).split("-").some((word) => word !== "" && toCheck.includes(word));
}

function forbiddenWordsIn(song, result) {
    const songName = slugify(song.name).replaceAll("-", "");
    const toCheck = slugify(result.name).replaceAll("-", "");
    return FORBIDDEN_WORDS.filter((word) => toCheck.includes(word) && !songName.includes(word));
}

/* ---------- scoring ---------- */

// song: { name, artists: [..], album, duration }
// result: { id, name, artists: [..] | null, author, duration, verified, album, views }
// Returns [{ result, score }] for the results that pass spotDL's checks.
export function orderResults(results, song) {
    const scored = [];
    for (const result of results) {
        if (!checkCommonWord(song, result)) continue;

        let artistsMatch = calcMainArtistMatch(song, result) + calcArtistsMatch(song, result);
        artistsMatch /= song.artists.length > 1 ? 2 : 1;
        artistsMatch = artistsMatchFixup1(song, result, artistsMatch);
        artistsMatch = artistsMatchFixup2(song, result, artistsMatch);
        artistsMatch = artistsMatchFixup3(song, result, artistsMatch);

        let nameMatch = calcNameMatch(song, result);
        nameMatch -= 15 * forbiddenWordsIn(song, result).length;

        const albumMatch = calcAlbumMatch(song, result);
        const timeMatch = calcTimeMatch(song, result);

        if (nameMatch <= 60) continue;
        if (artistsMatch < 70) continue;

        let average = (artistsMatch + nameMatch) / 2;
        if (result.verified && result.album && albumMatch <= 80) average = (average + albumMatch) / 2;

        if (timeMatch < 25) continue;
        if (timeMatch < 50 && average < 75) continue;
        if (average <= 85 || timeMatch < 0) average = (average + timeMatch) / 2;

        scored.push({ result, score: Math.min(average, 100) });
    }
    return scored;
}

// Port of get_best_result: among the best matches (within 8 points), the most viewed one gets a bonus.
export function pickBest(scored) {
    if (!scored.length) return null;
    const sorted = [...scored].sort((a, b) => b.score - a.score);
    const close = sorted.filter((entry) => sorted[0].score - entry.score <= 8);
    if (close.length === 1) return close[0];

    const views = close.map((entry) => Number(entry.result.views) || 0);
    const highest = Math.max(...views);
    const lowest = Math.min(...views);
    if (highest === 0 || highest === lowest) return close[0];

    return close
        .map((entry, index) => ({
            ...entry,
            score: Math.min(entry.score + ((views[index] - lowest) / (highest - lowest)) * 15, 100)
        }))
        .reduce((a, b) => (b.score > a.score ? b : a));
}
