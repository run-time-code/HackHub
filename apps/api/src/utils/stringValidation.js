function hasControlCharacters(value) {
    for (const character of value) {
        const code = character.charCodeAt(0);
        if (code < 32 || code === 127) {
            return true;
        }
    }

    return false;
}

module.exports = { hasControlCharacters };
