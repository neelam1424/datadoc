from pathlib import Path

import pandas as pd

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_DIR =PROJECT_ROOT/ "data" / "raw"

csv_files = sorted(DATA_DIR.glob("*csv"))


if not csv_files:
    raise FileNotFoundError(
        f"No CSV files found in {DATA_DIR}"
    )

for file in csv_files:
    df = pd.read_csv(file, low_memory=False)

    print("\n" + "=" * 70)
    print(f"FILE: {file.name}")
    print("=" * 70)

    print(f"Total rows: {len(df):,}")
    print(f"Total colums: {len(df.columns)}")

    print("\nCOLUMN NAME:")
    print(df.columns.tolist())

    print("\n DATA TYPES:")
    print(df.dtypes)

    print("\nMISSING VALUES:")
    print(df.isnull().sum())

    print("\nDUPLICATE ROWS:")
    print(df.duplicated().sum())

    print("\nSAMPLE RECORDS:")
    print(df.head(3).to_string(index=False))



