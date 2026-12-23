IF DB_ID(N'{{DB_NAME_LITERAL}}') IS NULL
  CREATE DATABASE {{DB_NAME_IDENTIFIER}};
GO
USE {{DB_NAME_IDENTIFIER}};
GO
IF OBJECT_ID(N'dbo.Employees', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Employees (
    [معرف_الموظف] INT NOT NULL PRIMARY KEY,
    [الرقم] INT NOT NULL,
    [الاسم] NVARCHAR(100) NOT NULL,
    [تاريخ_الميلاد] DATE NULL,
    [الولاية] NVARCHAR(50) NULL
  );
END;
GO
IF OBJECT_ID(N'dbo.Job_data', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Job_data (
    [معرف_البيانات_الوظيفية] INT NOT NULL PRIMARY KEY,
    [معرف_الموظف] INT NOT NULL UNIQUE,
    [الدرجة] NVARCHAR(30) NULL,
    [تاريخ_التعيين] DATE NULL,
    [تاريخ_آخر_ترقية] DATE NULL
  );
END;
GO
IF OBJECT_ID(N'dbo.Qualifications', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Qualifications (
    [معرف_المؤهل] INT NOT NULL PRIMARY KEY,
    [معرف_الموظف] INT NOT NULL,
    [المؤهل_العلمي] NVARCHAR(30) NOT NULL,
    [التخصص] NVARCHAR(100) NULL
  );
END;
GO
IF OBJECT_ID(N'dbo.Record', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Record (
    [معرف_السجل] INT NOT NULL PRIMARY KEY,
    [معرف_الموظف] INT NOT NULL UNIQUE,
    [رقم_الاستمارة] NVARCHAR(20) NULL,
    [رقم_الفهرست] NVARCHAR(50) NULL,
    [ملاحظات_البيانات] NVARCHAR(500) NULL,
    [المصدر] NVARCHAR(300) NULL
  );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Employees_Name' AND object_id = OBJECT_ID(N'dbo.Employees'))
  CREATE NONCLUSTERED INDEX IX_Employees_Name ON dbo.Employees([الاسم]);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Job_data_Grade' AND object_id = OBJECT_ID(N'dbo.Job_data'))
  CREATE NONCLUSTERED INDEX IX_Job_data_Grade ON dbo.Job_data([الدرجة]);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Qualifications_EmployeeId' AND object_id = OBJECT_ID(N'dbo.Qualifications'))
  CREATE NONCLUSTERED INDEX IX_Qualifications_EmployeeId ON dbo.Qualifications([معرف_الموظف]);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Record_FormNo' AND object_id = OBJECT_ID(N'dbo.Record'))
  CREATE NONCLUSTERED INDEX IX_Record_FormNo ON dbo.Record([رقم_الاستمارة]);
GO
IF OBJECT_ID(N'dbo.App_Users', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.App_Users (
    Id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    Username NVARCHAR(50) NOT NULL UNIQUE,
    DisplayName NVARCHAR(100) NOT NULL,
    Role NVARCHAR(10) NOT NULL,
    PasswordSalt NVARCHAR(64) NOT NULL,
    PasswordHash NVARCHAR(256) NOT NULL,
    IsActive BIT NOT NULL DEFAULT 1,
    MustChangePassword BIT NOT NULL DEFAULT 0,
    CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
  );
END;
GO
DECLARE @roleConstraint SYSNAME;
DECLARE @dropRoleConstraint NVARCHAR(MAX);
WHILE EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE parent_object_id = OBJECT_ID(N'dbo.App_Users')
    AND definition LIKE N'%Role%'
)
BEGIN
  SELECT TOP (1) @roleConstraint = name
  FROM sys.check_constraints
  WHERE parent_object_id = OBJECT_ID(N'dbo.App_Users')
    AND definition LIKE N'%Role%';
  SET @dropRoleConstraint = N'ALTER TABLE dbo.App_Users DROP CONSTRAINT ' + QUOTENAME(@roleConstraint);
  EXEC(@dropRoleConstraint);
END;
IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE parent_object_id = OBJECT_ID(N'dbo.App_Users')
    AND name = N'CK_App_Users_Role'
)
  ALTER TABLE dbo.App_Users ADD CONSTRAINT CK_App_Users_Role
    CHECK (Role IN ('supervisor', 'hr', 'hr_manager'));
GO
IF COL_LENGTH(N'dbo.App_Users', N'MustChangePassword') IS NULL
  ALTER TABLE dbo.App_Users ADD MustChangePassword BIT NOT NULL
    CONSTRAINT DF_App_Users_MustChangePassword DEFAULT (0) WITH VALUES;
GO
IF OBJECT_ID(N'dbo.App_Audit', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.App_Audit (
    Id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    Ts DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    Username NVARCHAR(50) NULL,
    Category NVARCHAR(10) NOT NULL CHECK (Category IN ('account','employee')),
    Action NVARCHAR(50) NOT NULL,
    EmployeeId INT NULL,
    Detail NVARCHAR(MAX) NULL
  );
END;
GO
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'IX_App_Audit_Category_Ts' AND object_id = OBJECT_ID(N'dbo.App_Audit')
)
  CREATE NONCLUSTERED INDEX IX_App_Audit_Category_Ts
    ON dbo.App_Audit(Category, Ts DESC) INCLUDE (Username, Action, EmployeeId);
GO
IF OBJECT_ID(N'dbo.Employee_Status', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.Employee_Status (
    EmployeeId INT NOT NULL PRIMARY KEY,
    IsArchived BIT NOT NULL DEFAULT 0,
    Reason NVARCHAR(100) NULL,
    ArchivedAt DATETIME2 NULL,
    ArchivedBy NVARCHAR(50) NULL
  );
END;
GO
IF OBJECT_ID(N'dbo.App_Settings', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.App_Settings (
    SettingKey NVARCHAR(50) NOT NULL PRIMARY KEY,
    SettingValue NVARCHAR(500) NULL,
    UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedBy NVARCHAR(50) NULL
  );
END;
GO
IF OBJECT_ID(N'dbo.App_Backup_Log', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.App_Backup_Log (
    Id BIGINT IDENTITY(1,1) PRIMARY KEY,
    StartedAt DATETIME2 NOT NULL,
    FinishedAt DATETIME2 NULL,
    Status NVARCHAR(10) NOT NULL CHECK (Status IN ('running','success','failed')),
    TriggerType NVARCHAR(10) NOT NULL CHECK (TriggerType IN ('scheduled','manual')),
    TriggeredBy NVARCHAR(50) NULL,
    FilePath NVARCHAR(400) NULL,
    SizeBytes BIGINT NULL,
    Message NVARCHAR(500) NULL
  );
END;
GO
