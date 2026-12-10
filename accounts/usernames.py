import unicodedata


def normalize_username(username):
    return unicodedata.normalize("NFKC", username).strip().casefold()
