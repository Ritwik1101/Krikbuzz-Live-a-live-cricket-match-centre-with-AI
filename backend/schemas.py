from typing import List, Literal, Optional
from pydantic import BaseModel, Field

UserRole = Literal["fan", "admin"]
PredictionBucket = Literal["0-5", "6-10", "11+"]


class SignupRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=120)
    password: str = Field(..., min_length=6, max_length=128)
    name: str = Field(..., min_length=2, max_length=60)


class LoginRequest(BaseModel):
    email: str
    password: str


class PublicUser(BaseModel):
    id: str
    email: str
    name: str
    role: UserRole
    createdAt: str


class AuthResponse(BaseModel):
    token: str
    user: PublicUser


class PredictionRequest(BaseModel):
    innings: Literal[1, 2]
    over: int = Field(..., ge=0, le=19)
    bucket: PredictionBucket


class ChatRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=320)


class AskRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=300)


class AskResponse(BaseModel):
    answer: str
    grounded: bool
    asOfSeq: int


class SimulateRequest(BaseModel):
    outcome: Optional[Literal["dot", "1", "2", "3", "4", "6", "wide", "noball", "wicket"]] = None
