"""Authentication and authorization utilities."""

from datetime import datetime, timedelta, timezone
import hashlib

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import User

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")


def hash_password(password: str) -> str:
    """Hash a plaintext password with bcrypt."""
    password_bytes = password.encode()
    if len(password_bytes) > 72:
        password_bytes = hashlib.sha256(password_bytes).hexdigest().encode()
        return "bcrypt-sha256$" + bcrypt.hashpw(password_bytes, bcrypt.gensalt()).decode()
    return bcrypt.hashpw(password_bytes, bcrypt.gensalt()).decode()


def verify_password(password: str, hashed: str) -> bool:
    """Verify a plaintext password against its bcrypt hash."""
    if hashed.startswith("bcrypt-sha256$"):
        password_bytes = hashlib.sha256(password.encode()).hexdigest().encode()
        hashed = hashed.removeprefix("bcrypt-sha256$")
    else:
        # Older bcrypt releases silently truncated inputs at 72 bytes.
        password_bytes = password.encode()[:72]
    return bcrypt.checkpw(password_bytes, hashed.encode())


def create_token(user: User) -> str:
    """Create a JWT access token for the given user."""
    expires = datetime.now(timezone.utc) + timedelta(
        minutes=settings.access_token_minutes
    )
    payload = {"sub": str(user.id), "exp": expires}
    return jwt.encode(payload, settings.secret_key, algorithm="HS256")


def current_user(
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> User:
    """FastAPI dependency — decode the JWT and return the authenticated user."""
    credentials_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Session expired. Sign in again.",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=["HS256"])
        user_id = int(payload["sub"])
    except (jwt.PyJWTError, ValueError, KeyError):
        raise credentials_error

    user = db.get(User, user_id)
    if not user or not user.is_active:
        raise credentials_error

    return user


def require_roles(*roles: str):
    """Factory for a FastAPI dependency that restricts access by user role."""

    def check(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your role does not allow this action.",
            )
        return user

    return check
