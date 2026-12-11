# 🎓 AcademiQ – AI-Powered Student Performance Analysis and Report Generation System

<p align="center">
  <b>Making Student Performance Analysis Smarter with Artificial Intelligence</b>
</p>

## 📌 About the Project

**AcademiQ** is an AI-powered student performance analysis and report generation system developed to simplify academic performance evaluation for teachers and students.

Traditional student performance analysis involves manually checking attendance, examination marks, and assignment marks. This process takes time and makes it difficult to identify students who need additional academic support.

AcademiQ automates this process by analyzing student attendance, descriptive examination marks, and assignment marks. It uses the **Google Gemini API** to generate meaningful performance insights, identify strengths and weaknesses, and provide personalized recommendations.

The platform provides interactive dashboards, academic analytics, student management, section-wise analysis, and downloadable PDF reports.

## 🎯 Project Objectives

- Automate student academic performance analysis.
- Analyze attendance, descriptive marks, and assignment marks.
- Reduce manual work for teachers.
- Identify students' academic strengths and weaknesses.
- Generate AI-based performance insights.
- Provide personalized recommendations for improvement.
- Monitor individual and section-wise performance.
- Generate downloadable student performance reports.

## ✨ Key Features

### 👨‍🏫 1. Teacher Module
- Teacher registration and secure login.
- Teacher dashboard.
- Upload academic datasets.
- Manage student information.
- View student performance.
- Analyze section-wise performance.
- Generate individual student reports.
- Access AI-generated insights.

### 👨‍🎓 2. Student Module
- Student registration and login.
- Student authentication using Hall Ticket Number.
- View personal academic details.
- Check attendance and examination marks.
- View assignment performance.
- Access AI-generated performance insights.
- View personalized recommendations.

### 📊 3. Performance Analytics
- Attendance percentage calculation.
- Descriptive marks analysis.
- Assignment marks analysis.
- Individual student performance analysis.
- Section-wise performance analysis.
- Identification of academic strengths and weaknesses.
- Visual representation through dashboards and charts.

### 🤖 4. AI-Based Performance Analysis
AcademiQ integrates the **Google Gemini API** to generate intelligent academic insights.

AI capabilities include:
- Generating natural-language performance explanations.
- Identifying student strengths.
- Identifying areas that need improvement.
- Providing personalized academic recommendations.
- Helping teachers understand student performance more easily.

**AI Integration:** Google Gemini API  
**AI Approach:** Pre-trained Gemini model with prompt engineering.

The backend performs numerical calculations, while Gemini generates natural-language explanations and recommendations. The project does not require custom model training or fine-tuning.

### 📄 5. PDF Report Generation
- Generate individual student performance reports.
- Include attendance and marks information.
- Display academic performance insights.
- Include AI-generated recommendations.
- Download reports in PDF format.

### 📁 6. Dataset Management
The system works with three major academic datasets:

1. **Attendance Dataset** – Contains student attendance information.
2. **Descriptive Marks Dataset** – Contains descriptive examination marks.
3. **Assignment Marks Dataset** – Contains assignment marks.

The system processes the uploaded datasets and matches student records using Hall Ticket Numbers.

## 🛠️ Technologies Used

| Category | Technologies |
|---|---|
| Frontend | React.js, HTML5, CSS, JavaScript |
| Styling | Tailwind CSS |
| Frontend Build Tool | Vite |
| Backend | Node.js, Express.js |
| Database | MongoDB Atlas |
| Database Integration | Mongoose |
| AI Integration | Google Gemini API |
| Authentication | JWT, bcryptjs |
| Data Processing | ExcelJS |
| PDF Processing | PDF.js |
| PDF Generation | jsPDF |
| File Upload | Multer |
| Version Control | Git, GitHub |
| Development Tool | Google Antigravity |
| Backend Deployment | Render |

## 🏗️ System Architecture

AcademiQ follows a frontend-backend-database architecture integrated with a Generative AI service.

### System Workflow

1. Teacher or student accesses the application.
2. React frontend provides the user interface.
3. Backend receives requests and handles authentication.
4. Teachers upload attendance, descriptive marks, and assignment datasets.
5. Backend processes and validates the uploaded data.
6. Student records are matched using Hall Ticket Numbers.
7. MongoDB Atlas stores the required application records.
8. Performance analysis logic calculates attendance and marks.
9. Relevant performance information is sent to the Google Gemini API.
10. Gemini generates performance insights and recommendations.
11. Results are displayed on dashboards.
12. Teachers can generate and download PDF reports.

## 🔄 Working Methodology

**Step 1 – User Authentication**

Teachers and students log in using their registered credentials.

**Step 2 – Dataset Upload**

Teachers upload the three academic datasets.

**Step 3 – Data Processing**

The backend extracts and processes the uploaded academic information.

**Step 4 – Data Validation**

The system checks missing and invalid values and matches student records using Hall Ticket Numbers.

**Step 5 – Performance Calculation**

The backend calculates attendance percentages and academic marks.

**Step 6 – AI Integration**

Relevant performance information is sent to the Google Gemini API using prompts.

**Step 7 – AI Insights**

Gemini generates understandable performance explanations and personalized recommendations.

**Step 8 – Dashboard Visualization**

The processed results and AI insights are displayed through dashboards and analytics.

**Step 9 – Report Generation**

Teachers can generate and download student performance reports in PDF format.

## 🧠 Generative AI Integration

AcademiQ uses Google's Gemini Large Language Model through the Gemini API.

The integration follows these steps:

1. Backend prepares the student's performance information.
2. A prompt is created with relevant academic details.
3. The prompt is sent to the Gemini API.
4. Gemini processes the information.
5. The model generates performance insights and recommendations.
6. The generated response is returned to the application.
7. The frontend displays the AI-generated insights.

**Important:** Gemini is a pre-trained model. AcademiQ uses prompt engineering and API integration rather than training a custom AI model.

## 🗄️ Database Management

AcademiQ uses **MongoDB Atlas** as its cloud database.

The database stores application information such as:

- Registered teacher accounts.
- Registered student accounts.
- Academic records.
- Attendance records.
- Assignment records.
- Uploaded dataset information.
- Performance reports.

## 🚀 Deployment

The project uses the following deployment and development tools:

- **Render:** Backend hosting.
- **MongoDB Atlas:** Cloud database.
- **GitHub:** Source code management and version control.
- **Google Antigravity:** Development environment.

## 📸 Application Screenshots

Add your actual project screenshots in this section.

| Module | Screenshot |
|---|---|
| Login and Registration | Add Screenshot |
| Teacher Dashboard | Add Screenshot |
| Dataset Upload | Add Screenshot |
| Student Management | Add Screenshot |
| Performance Analytics | Add Screenshot |
| Section-Wise Analysis | Add Screenshot |
| AI-Generated Report | Add Screenshot |
| PDF Report | Add Screenshot |

## 🔮 Future Scope

- Mobile application development.
- Predictive student performance analysis.
- Advanced academic analytics.
- Improved personalized learning recommendations.
- Additional visualization and reporting features.
- Early identification of students who need academic support.

## 🎯 Project Outcome

AcademiQ provides an intelligent and automated approach to student performance evaluation.

By combining academic data processing, performance analytics, database management, and Generative AI, the system helps teachers monitor student progress and helps students understand their academic performance.

## 👥 Project Information

| Detail | Description |
|---|---|
| Project Name | AcademiQ |
| Project Domain | Artificial Intelligence and Education Technology |
| Project Type | Academic Project |
| Department | Computer Science and Engineering |
| AI Integration | Google Gemini API |
| Database | MongoDB Atlas |
| Backend Hosting | Render |
| Development Tool | Google Antigravity |

## ⭐ Support

If you find this project interesting, consider giving this repository a star!

**Thank you for visiting AcademiQ!**
