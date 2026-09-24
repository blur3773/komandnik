import json
from functools import wraps

from django.http import JsonResponse


def success(data=None, *, status=200):
    return JsonResponse({"data": data}, status=status)


def error(code, message, *, status=400, fields=None):
    payload = {"code": code, "message": message}
    if fields:
        payload["fields"] = fields
    return JsonResponse({"error": payload}, status=status)


def parse_json(request):
    if not request.body:
        return {}, None
    try:
        payload = json.loads(request.body)
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None, error("invalid_json", "Тело запроса должно содержать корректный JSON.")
    if not isinstance(payload, dict):
        return None, error("invalid_json", "Корневое значение JSON должно быть объектом.")
    return payload, None


def api_login_required(view):
    @wraps(view)
    def wrapped(request, *args, **kwargs):
        if not request.user.is_authenticated:
            return error("authentication_required", "Необходима авторизация.", status=401)
        return view(request, *args, **kwargs)

    return wrapped


def method_not_allowed(allowed):
    response = error("method_not_allowed", "Метод запроса не поддерживается.", status=405)
    response["Allow"] = ", ".join(allowed)
    return response


def validation_fields(exc):
    if hasattr(exc, "message_dict"):
        return {key: list(messages) for key, messages in exc.message_dict.items()}
    return {"non_field_errors": list(exc.messages)}
