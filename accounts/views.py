from django.contrib.auth import authenticate, get_user_model, login, logout
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.middleware.csrf import get_token

from common.api import api_login_required, error, method_not_allowed, parse_json, success


def serialize_user(user):
    return {"id": user.id, "username": user.get_username(), "email": user.email}


def csrf_token(request):
    if request.method != "GET":
        return method_not_allowed(["GET"])
    return success({"csrf_token": get_token(request)})


def register(request):
    if request.method != "POST":
        return method_not_allowed(["POST"])
    payload, parse_error = parse_json(request)
    if parse_error:
        return parse_error

    username = str(payload.get("username", "")).strip()
    email = str(payload.get("email", "")).strip()
    password = payload.get("password", "")
    if not isinstance(password, str):
        return error("validation_error", "Пароль должен быть строкой.", fields={"password": ["Ожидается строка."]})
    fields = {}
    if not username:
        fields["username"] = ["Обязательное поле."]
    if not password:
        fields["password"] = ["Обязательное поле."]
    if fields:
        return error("validation_error", "Исправьте ошибки в полях.", fields=fields)

    User = get_user_model()
    if User.objects.filter(username=username).exists():
        return error(
            "validation_error",
            "Исправьте ошибки в полях.",
            fields={"username": ["Пользователь с таким именем уже существует."]},
        )

    candidate = User(username=username, email=email)
    try:
        candidate.full_clean(exclude=["password"])
    except ValidationError as exc:
        fields = (
            {key: list(messages) for key, messages in exc.message_dict.items()}
            if hasattr(exc, "message_dict")
            else {"non_field_errors": list(exc.messages)}
        )
        return error(
            "validation_error",
            "Исправьте ошибки в полях.",
            fields=fields,
        )
    try:
        validate_password(password, user=candidate)
    except ValidationError as exc:
        return error(
            "validation_error",
            "Исправьте ошибки в полях.",
            fields={"password": list(exc.messages)},
        )

    user = User.objects.create_user(username=username, email=email, password=password)
    login(request, user)
    return success(serialize_user(user), status=201)


def login_view(request):
    if request.method != "POST":
        return method_not_allowed(["POST"])
    payload, parse_error = parse_json(request)
    if parse_error:
        return parse_error

    username = str(payload.get("username", "")).strip()
    password = payload.get("password", "")
    if not isinstance(password, str):
        return error("invalid_credentials", "Неверное имя пользователя или пароль.", status=401)
    user = authenticate(request, username=username, password=password)
    if user is None:
        return error("invalid_credentials", "Неверное имя пользователя или пароль.", status=401)
    login(request, user)
    return success(serialize_user(user))


@api_login_required
def logout_view(request):
    if request.method != "POST":
        return method_not_allowed(["POST"])
    logout(request)
    return success(None)


@api_login_required
def me(request):
    if request.method != "GET":
        return method_not_allowed(["GET"])
    return success(serialize_user(request.user))
