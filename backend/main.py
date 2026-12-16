from fastapi import FastAPI, HTTPException, Header
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Optional, List
from app.auth import sign_up, sign_in, sign_out
from app.questions import generate_interview
from app.evaluate import evaluate_answer, summarize_session
from app.database import supabase

app = FastAPI(title="MockUp API", version="2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "https://mockup.vercel.app", "*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class SignUpRequest(BaseModel):
    email: str
    password: str

class SignInRequest(BaseModel):
    email: str
    password: str

class QuestionRequest(BaseModel):
    job_description: str
    interview_type: str
    difficulty: str
    count: int = 5

class EvaluateRequest(BaseModel):
    question: str
    answer: str = ""
    job_description: str
    difficulty: str
    interview_type: str = "behavioral"  # the session type; kept for older clients
    question_type: Optional[str] = None  # intro | technical | behavioral | closing
    skill: str = ""
    what_to_look_for: str = ""
    ideal_points: List[str] = []
    answer_duration: Optional[int] = None
    typed: bool = False

class SummaryRequest(BaseModel):
    results: list
    role_name: str = "this role"
    difficulty: str = "fresher"

class SaveInterviewRequest(BaseModel):
    role_name: str = "Interview Session"
    job_description: str
    interview_type: str
    difficulty: str
    questions: list
    results: list
    overall_score: float

def current_user_id(authorization: Optional[str]) -> str:
    """Return the Supabase user id from the 'Authorization: Bearer <token>' header."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Please log in again.")
    token = authorization.split(" ", 1)[1].strip()
    try:
        res = supabase.auth.get_user(token)
        user = getattr(res, "user", None)
        if user and user.id:
            return user.id
    except Exception as e:
        print(f"Token check failed: {e}")
    raise HTTPException(status_code=401, detail="Your session expired. Please log in again.")

@app.get("/")
def root():
    return {"status": "MockUp API is live", "version": "2.0", "scoring": "rubric"}

@app.post("/auth/signup")
def signup(req: SignUpRequest):
    result = sign_up(req.email, req.password)
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result["error"])
    return result

@app.post("/auth/signin")
def signin(req: SignInRequest):
    result = sign_in(req.email, req.password)
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result["error"])
    return result

@app.post("/evaluate")
def evaluate(req: EvaluateRequest):
    try:
        q_type = req.question_type or req.interview_type
        if q_type == "mixed":
            q_type = "behavioral"
        return evaluate_answer(
            question=req.question,
            answer=req.answer,
            jd=req.job_description,
            difficulty=req.difficulty,
            question_type=q_type,
            skill=req.skill,
            what_to_look_for=req.what_to_look_for,
            ideal_points=req.ideal_points,
            answer_duration=req.answer_duration,
            typed=req.typed,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/evaluate/summary")
def evaluate_summary(req: SummaryRequest):
    try:
        return summarize_session(req.results, req.role_name, req.difficulty)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/interview/save")
def save_interview(req: SaveInterviewRequest, authorization: Optional[str] = Header(None)):
    user_id = current_user_id(authorization)
    try:
        data = supabase.table("interviews").insert({
            "user_id": user_id,
            "job_description": req.job_description,
            "role_name": req.role_name,
            "interview_type": req.interview_type,
            "difficulty": req.difficulty,
            "questions": req.questions,
            "results": req.results,
            "overall_score": req.overall_score
        }).execute()
        return {"success": True, "data": data.data}
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/interview/history/{user_id}")
def get_history(user_id: str, authorization: Optional[str] = Header(None)):
    token_user = current_user_id(authorization)
    if token_user != user_id:
        raise HTTPException(status_code=403, detail="You can only view your own interviews.")
    try:
        data = supabase.table("interviews")\
            .select("*")\
            .eq("user_id", user_id)\
            .order("created_at", desc=True)\
            .execute()
        return {"history": data.data}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
@app.post("/questions/generate")
def questions(req: QuestionRequest):
    try:
        plan = generate_interview(
            req.job_description,
            req.interview_type,
            req.difficulty,
            req.count
        )
        return {
            "questions": plan["questions"],
            "role_name": plan["role"],
            "tailored": plan.get("tailored", True),
            "jd_profile": {
                "must_have_skills": plan["must_have_skills"],
                "nice_to_have_skills": plan["nice_to_have_skills"],
                "responsibilities": plan["responsibilities"],
            },
        }
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))