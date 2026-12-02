"""Complete Authentication router — registration, login, profile, and password recovery."""

from email.message import EmailMessage
import hashlib
import hmac
import logging
import secrets
import smtplib
import ssl
import time

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import AuditLog, Organization, PasswordResetToken, User
from ..schemas.auth import (
    AuthResponse,
    ForgotPasswordRequest,
    LoginInput,
    RegisterInput,
    ResetPasswordRequest,
    StatusResponse,
    UserResponse,
)
from ..security import create_token, current_user, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["Auth"])
logger = logging.getLogger(__name__)
PASSWORD_RESET_TTL_SECONDS = 15 * 60


def _send_password_reset_email(email: str, code: str) -> None:
    message = EmailMessage()
    message["Subject"] = "SafeGuard AI password reset"
    message["From"] = settings.smtp_from_email
    message["To"] = email
    message.set_content(
        f"Your SafeGuard AI password reset code is: {code}\n"
        f"This code expires in {PASSWORD_RESET_TTL_SECONDS // 60} minutes."
    )

    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
        if settings.smtp_use_tls:
            smtp.starttls(context=ssl.create_default_context())
        if settings.smtp_username:
            smtp.login(settings.smtp_username, settings.smtp_password)
        smtp.send_message(message)


def _user_response(user: User, org_name: str | None = None) -> UserResponse:
    return UserResponse(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        organization_id=user.organization_id,
        organization_name=org_name,
    )


@router.get("/status", response_model=StatusResponse)
def check_status(db: Session = Depends(get_db)):
    """Check whether any accounts have been created in the application."""
    count = db.scalar(select(func.count(User.id)))
    return {"initialized": (count or 0) > 0}


@router.post("/register", status_code=status.HTTP_201_CREATED, response_model=AuthResponse)
def register(body: RegisterInput, db: Session = Depends(get_db)):
    """Create a new user account with secure password hashing and organization binding."""
    clean_email = body.email.lower().strip()
    clean_name = body.full_name.strip()

    # 1. Check for duplicate email
    existing_user = db.scalar(select(User).where(User.email == clean_email))
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email address already exists. Please sign in instead.",
        )

    # 2. Organization Isolation: Every newly registered account gets their own distinct organization
    is_first_user = (db.scalar(select(func.count(User.id))) or 0) == 0
    org_name = body.organization.strip() if (body.organization and body.organization.strip()) else f"{clean_name}'s Organization"
    org = Organization(name=org_name)
    db.add(org)
    db.flush()

    # 3. Create User Account
    user_role = "admin" if is_first_user else "safety_officer"
    new_user = User(
        organization_id=org.id,
        email=clean_email,
        full_name=clean_name,
        password_hash=hash_password(body.password),
        role=user_role,
        is_active=True,
    )
    db.add(new_user)
    db.flush()

    # 4. Audit Log
    db.add(
        AuditLog(
            organization_id=org.id,
            user_id=new_user.id,
            action="user.registered",
            detail={"email": clean_email, "role": user_role},
        )
    )
    db.commit()
    db.refresh(new_user)

    token = create_token(new_user)
    return AuthResponse(
        access_token=token,
        token_type="bearer",
        user=_user_response(new_user, org.name),
    )


@router.post("/login", response_model=AuthResponse)
def login(
    form: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
):
    """Authenticate with username (email) and password."""
    clean_email = form.username.lower().strip()
    user = db.scalar(select(User).where(User.email == clean_email))

    if not user or not user.is_active or not verify_password(form.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email address or password. Please verify your credentials.",
        )

    # Audit log
    db.add(
        AuditLog(
            organization_id=user.organization_id,
            user_id=user.id,
            action="auth.login",
        )
    )
    db.commit()

    org = db.get(Organization, user.organization_id)
    token = create_token(user)
    return AuthResponse(
        access_token=token,
        token_type="bearer",
        user=_user_response(user, org.name if org else None),
    )


@router.post("/forgot-password")
def forgot_password(body: ForgotPasswordRequest, db: Session = Depends(get_db)):
    """Request a password recovery reset code."""
    is_development = settings.app_env.lower() in {"development", "dev", "test"}
    if not is_development and not settings.email_delivery_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Password recovery email is not configured.",
        )

    clean_email = body.email.lower().strip()
    user = db.scalar(select(User).where(User.email == clean_email))

    if not user:
        return {"ok": True, "message": "If the account exists, a recovery code has been sent."}

    reset_code = secrets.token_urlsafe(18)
    db.execute(delete(PasswordResetToken).where(PasswordResetToken.user_id == user.id))
    db.add(
        PasswordResetToken(
            user_id=user.id,
            code_hash=hashlib.sha256(reset_code.encode()).hexdigest(),
            expires_at=int(time.time()) + PASSWORD_RESET_TTL_SECONDS,
        )
    )

    if is_development:
        db.commit()
        return {
            "ok": True,
            "message": "Development-only recovery code generated.",
            "reset_code": reset_code,
        }

    try:
        _send_password_reset_email(clean_email, reset_code)
    except (OSError, smtplib.SMTPException):
        db.rollback()
        logger.error("Password reset email delivery failed.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Password recovery email could not be sent.",
        )

    db.commit()
    return {"ok": True, "message": "If the account exists, a recovery code has been sent."}


@router.post("/reset-password")
def reset_password(body: ResetPasswordRequest, db: Session = Depends(get_db)):
    """Reset user password using verification code."""
    clean_email = body.email.lower().strip()
    user = db.scalar(select(User).where(User.email == clean_email))
    reset_token = (
        db.scalar(
            select(PasswordResetToken)
            .where(PasswordResetToken.user_id == user.id)
            .order_by(PasswordResetToken.id.desc())
        )
        if user
        else None
    )
    provided_hash = hashlib.sha256(body.reset_code.strip().encode()).hexdigest()
    if (
        not user
        or not reset_token
        or reset_token.expires_at <= int(time.time())
        or not hmac.compare_digest(reset_token.code_hash, provided_hash)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired reset code. Please request a new recovery code.",
        )

    user.password_hash = hash_password(body.new_password)
    db.delete(reset_token)
    db.add(
        AuditLog(
            organization_id=user.organization_id,
            user_id=user.id,
            action="auth.password_reset",
        )
    )
    db.commit()

    return {"ok": True, "message": "Your password has been reset successfully. You can now sign in."}


@router.get("/me", response_model=UserResponse)
def get_current_user_profile(
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """Return the authenticated user's profile with organization information."""
    org = db.get(Organization, user.organization_id)
    return _user_response(user, org.name if org else None)
