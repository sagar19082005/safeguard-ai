"""Pydantic schemas for authentication and password recovery."""

from pydantic import BaseModel, EmailStr, Field, model_validator


class RegisterInput(BaseModel):
    """User account registration payload."""

    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    confirm_password: str | None = None
    organization: str | None = Field(default=None, max_length=160)

    @model_validator(mode="after")
    def check_passwords_match(self):
        if self.confirm_password is not None and self.password != self.confirm_password:
            raise ValueError("Passwords do not match. Please re-enter your password.")
        return self


class LoginInput(BaseModel):
    """JSON login payload."""

    email: EmailStr
    password: str = Field(min_length=1)


class ForgotPasswordRequest(BaseModel):
    """Forgot password request payload."""

    email: EmailStr


class ResetPasswordRequest(BaseModel):
    """Password reset payload with verification."""

    email: EmailStr
    reset_code: str = Field(min_length=4, max_length=64)
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str | None = None

    @model_validator(mode="after")
    def check_passwords_match(self):
        if self.confirm_password is not None and self.new_password != self.confirm_password:
            raise ValueError("Passwords do not match. Please re-enter your password.")
        return self


class UserResponse(BaseModel):
    """Public user data returned by auth endpoints."""

    id: int
    email: str
    full_name: str
    role: str
    organization_id: int | None = None
    organization_name: str | None = None


class AuthResponse(BaseModel):
    """Login / register response with JWT token + user details."""

    access_token: str
    token_type: str = "bearer"
    user: UserResponse


class StatusResponse(BaseModel):
    """Whether any users exist in the system."""

    initialized: bool
