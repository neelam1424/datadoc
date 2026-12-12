import os
from pathlib import Path

import psycopg
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[1]

load_dotenv(PROJECT_ROOT/ ".env")


def get_connection():
    return psycopg.connect(
        host="127.0.0.1",
        port=int(os.environ["POSTGRES_PORT"]),
        dbname=os.environ["POSTGRES_DB"],
        user=os.environ["POSTGRES_USER"],
        password=os.environ["POSTGRES_PASSWORD"]
    )


if __name__ == "__main__":

    with get_connection() as conn:
        with conn.cursor() as cur:

            cur.execute("""
                SELECT 
                    current_database(),
                    current_user,
                    version();
            """)
            print(cur.fetchone())