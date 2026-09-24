from common.api import error


def csrf_failure(request, reason=""):
    return error(
        "csrf_failed",
        "CSRF-токен отсутствует или недействителен.",
        status=403,
    )
