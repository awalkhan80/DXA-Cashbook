import React, { useState } from 'react';
import { TestResultItem } from '../types/accounting';
import { runAllAccountingTests } from '../utils/testRunner';
import { ShieldCheck, Play, CheckCircle2, XCircle, FileText } from 'lucide-react';

export const AuditTestReportView: React.FC = () => {
  const [testResults, setTestResults] = useState<TestResultItem[]>([]);
  const [hasRun, setHasRun] = useState(false);

  const handleRunTests = () => {
    const results = runAllAccountingTests();
    setTestResults(results);
    setHasRun(true);
  };

  const allPassed = testResults.length > 0 && testResults.every(t => t.status === 'Pass');

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">Phase 6 & 8 Accounting Audit & Test Report</h2>
            <p className="text-xs text-slate-500">Automated test runner verifying Tests 1-15 (Double-entry balance, registers, transfers, reversals, persistence).</p>
          </div>
        </div>

        <button
          onClick={handleRunTests}
          className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm transition shadow-md shadow-indigo-900/20 flex items-center"
        >
          <Play className="w-4 h-4 mr-2" /> Run Automated Test Suite (Tests 1-15)
        </button>
      </div>

      {hasRun && (
        <div className={`p-4 rounded-2xl border flex items-center space-x-3 ${
          allPassed ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'
        }`}>
          {allPassed ? <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" /> : <XCircle className="w-6 h-6 text-amber-600 shrink-0" />}
          <div>
            <div className="font-bold text-sm">
              {allPassed ? 'All 15 Accounting Test Scenarios Passed Successfully!' : 'Test Suite Completed with Warnings'}
            </div>
            <div className="text-xs opacity-90 mt-0.5">
              Double-entry debits equal credits, register balances are verified, and offline storage persistence is confirmed.
            </div>
          </div>
        </div>
      )}

      {/* Test Report Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900 flex items-center">
            <FileText className="w-4 h-4 mr-2 text-indigo-600" /> Final Testing Verification Report (Phase 8)
          </h3>
          <span className="text-xs text-slate-400 font-mono">Total Tests: 15</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100 text-slate-400 font-semibold text-xs uppercase tracking-wider">
                <th className="py-3 px-4">Test #</th>
                <th className="py-3 px-4">Test Scenario</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4">Actual Result / Calculation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {testResults.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-12 text-center text-slate-400">
                    Click "Run Automated Test Suite" above to execute all 15 financial logic tests.
                  </td>
                </tr>
              ) : (
                testResults.map((t) => (
                  <tr key={t.testNumber} className="hover:bg-slate-50/50">
                    <td className="py-3 px-4 font-mono text-xs font-bold text-slate-500">Test {t.testNumber}</td>
                    <td className="py-3 px-4 font-semibold text-slate-900">{t.title}</td>
                    <td className="py-3 px-4 text-center">
                      <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-bold ${
                        t.status === 'Pass' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}>
                        {t.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs font-mono text-slate-600">{t.result}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
