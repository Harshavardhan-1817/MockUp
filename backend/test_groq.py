import os
from dotenv import load_dotenv
load_dotenv()
from langchain_groq import ChatGroq
llm = ChatGroq(api_key=os.getenv('GROQ_API_KEY'), model_name=os.getenv('GROQ_EVAL_MODEL', 'openai/gpt-oss-120b'), reasoning_effort='low', model_kwargs={'include_reasoning': False})
res = llm.invoke('Say hello in one word')
print(res.content)