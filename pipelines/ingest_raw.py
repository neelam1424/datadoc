from pathlib import Path

from psycopg import sql

from pipelines.db_connection import get_connection


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = PROJECT_ROOT / "data" / "raw"

DATASETS = {
    "customers": "olist_customers_dataset.csv",
    "orders": "olist_orders_dataset.csv",
    "order_items": "olist_order_items_dataset.csv",
    "order_payments": "olist_order_payments_dataset.csv",
    "products": "olist_products_dataset.csv",
    "sellers": "olist_sellers_dataset.csv"
}

def ingest_data():
    with get_connection() as conn:
        with conn.cursor() as cur:

            for table, filename in DATASETS.items():
                file_path = DATA_DIR / filename

                print(f"Loading {table}...")

                table_name = sql.Identifier("raw", table)

                cur.execute(
                    sql.SQL("TRUNCATE TABLE {}")
                    .format(table_name)
                )

                copy_query = sql.SQL("""
                    COPY {}
                    FROM STDIN
                    WITH (FORMAT CSV, HEADER TRUE)
                """).format(table_name)

                with cur.copy(copy_query) as copy:
                    with file_path.open("rb") as file:
                        while chunk := file.read(65536):
                            copy.write(chunk)
                cur.execute(
                    sql.SQL("SELECT COUNT(*) FROM {}")
                    .format(table_name)
                )

                row_count = cur.fetchone()[0]

                print(f"Loaded {row_count:,} records")

    print("\nIngestion completed successfully!")


if __name__ == "__main__":
    ingest_data()